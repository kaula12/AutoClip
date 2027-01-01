"""
AutoClip Python Engine — ClipsAI + yt-dlp Worker
Provides a JSON CLI interface invoked by the Node.js AutoClip server:
  - status       : Check installed Python, ClipsAI, WhisperX, PyTorch/CUDA, and yt-dlp
  - find-clips   : Transcribe with ClipsAI (WhisperX) and segment clips with ClipFinder (TextTiling)
  - resize       : Dynamically crop a clip to 9:16 tracking the active speaker (Pyannote + MediaPipe/MTCNN)
"""

import argparse
import json
import os
import sys
import traceback


def emit(payload: dict, exit_code: int = 0) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    sys.exit(exit_code)


def cmd_status(_args: argparse.Namespace) -> None:
    import importlib.metadata
    import importlib.util

    info = {
        "ok": True,
        "pythonVersion": sys.version.split()[0],
        "pythonExecutable": sys.executable,
        "clipsaiAvailable": False,
        "clipsaiVersion": None,
        "whisperxAvailable": False,
        "ytdlpAvailable": False,
        "ytdlpVersion": None,
        "torchAvailable": False,
        "cudaAvailable": False,
        "deviceName": "cpu",
        "errors": [],
    }

    # Fast metadata + libmagic check (<150ms) so /api/status never blocks loading PyTorch/WhisperX
    magic_ok = False
    try:
        import magic  # type: ignore  # noqa: F401

        magic_ok = True
    except Exception as exc:
        info["errors"].append(f"libmagic: {exc}")

    if importlib.util.find_spec("clipsai") is not None:
        if magic_ok:
            info["clipsaiAvailable"] = True
            try:
                info["clipsaiVersion"] = importlib.metadata.version("clipsai")
            except Exception:
                info["clipsaiVersion"] = "installed"
        else:
            info["errors"].append("clipsai requires libmagic (python-magic-bin on Windows)")
    else:
        info["errors"].append("clipsai package is not installed")

    if importlib.util.find_spec("whisperx") is not None:
        info["whisperxAvailable"] = True
    else:
        info["errors"].append("whisperx package is not installed")

    if importlib.util.find_spec("yt_dlp") is not None:
        info["ytdlpAvailable"] = True
        try:
            info["ytdlpVersion"] = importlib.metadata.version("yt-dlp")
        except Exception:
            info["ytdlpVersion"] = "installed"
    else:
        info["errors"].append("yt-dlp package is not installed")

    if importlib.util.find_spec("torch") is not None:
        info["torchAvailable"] = True
        try:
            torch_ver = importlib.metadata.version("torch")
            if "+cu" in torch_ver:
                info["cudaAvailable"] = True
                info["deviceName"] = f"cuda ({torch_ver})"
            else:
                info["deviceName"] = f"cpu ({torch_ver})"
        except Exception:
            info["deviceName"] = "cpu"
    else:
        info["errors"].append("torch package is not installed")

    emit(info)


def extract_words_from_transcription(transcription) -> list[dict]:
    words_out: list[dict] = []

    # ClipsAI Transcription exposes word_info / words / get_word_info depending on version
    word_entries = None
    if hasattr(transcription, "words"):
        try:
            word_entries = transcription.words
        except Exception:
            word_entries = None
    if word_entries is None and hasattr(transcription, "get_word_info"):
        try:
            word_entries = transcription.get_word_info()
        except Exception:
            word_entries = None
    if word_entries is None and hasattr(transcription, "word_info"):
        word_entries = getattr(transcription, "word_info", None)

    if word_entries:
        for item in word_entries:
            if isinstance(item, dict):
                text = str(item.get("word") or item.get("text") or "").strip()
                start = item.get("start_time", item.get("start"))
                end = item.get("end_time", item.get("end"))
            else:
                text = str(getattr(item, "word", getattr(item, "text", ""))).strip()
                start = getattr(item, "start_time", getattr(item, "start", None))
                end = getattr(item, "end_time", getattr(item, "end", None))

            if not text or start is None or end is None:
                continue
            s = float(start)
            e = max(s + 0.06, float(end))
            words_out.append({"word": text, "start": round(s, 3), "end": round(e, 3)})

    return words_out


def cmd_find_clips(args: argparse.Namespace) -> None:
    try:
        from clipsai import ClipFinder, Transcriber  # type: ignore

        video_path = os.path.abspath(args.video)
        if not os.path.exists(video_path):
            emit({"ok": False, "error": f"Video file not found: {video_path}"}, 1)

        device = args.device
        if device == "auto":
            try:
                import torch  # type: ignore

                device = "cuda" if torch.cuda.is_available() else "cpu"
            except Exception:
                device = "cpu"

        transcriber = Transcriber(model_size=args.whisper_model, device=device)
        transcription = transcriber.transcribe(audio_file_path=video_path)

        words = extract_words_from_transcription(transcription)

        # ClipsAI ClipFinder (TextTiling semantic topic boundary detection)
        clipfinder = ClipFinder(
            min_clip_duration=int(args.min_duration),
            max_clip_duration=int(args.max_duration),
            device=device,
        )
        found = clipfinder.find_clips(transcription=transcription)

        clips_out = []
        for idx, clip in enumerate(found):
            start_s = round(float(clip.start_time), 2)
            end_s = round(float(clip.end_time), 2)
            dur = end_s - start_s
            if dur < max(8, args.min_duration - 5):
                continue
            if dur > min(59.0, float(args.max_duration) + 1.0):
                end_s = round(start_s + min(58.0, float(args.max_duration)), 2)

            clip_words = [
                w["word"] for w in words if w["end"] > start_s and w["start"] < end_s
            ]
            transcript_snippet = " ".join(clip_words).strip()
            clips_out.append(
                {
                    "index": idx,
                    "startSec": start_s,
                    "endSec": end_s,
                    "durationSec": round(end_s - start_s, 2),
                    "transcript": transcript_snippet,
                }
            )

        emit(
            {
                "ok": True,
                "device": device,
                "words": words,
                "clips": clips_out,
            }
        )
    except Exception as exc:
        emit(
            {
                "ok": False,
                "error": str(exc),
                "traceback": traceback.format_exc()[-1200:],
            },
            1,
        )


def cmd_resize(args: argparse.Namespace) -> None:
    try:
        import clipsai  # type: ignore
        from clipsai import resize  # type: ignore

        input_path = os.path.abspath(args.input)
        output_path = os.path.abspath(args.output)
        hf_token = (args.hf_token or os.environ.get("HUGGINGFACE_TOKEN") or "").strip()

        if not os.path.exists(input_path):
            emit({"ok": False, "error": f"Input video not found: {input_path}"}, 1)

        if not hf_token:
            emit(
                {
                    "ok": False,
                    "error": "Hugging Face access token is required for ClipsAI Pyannote active-speaker tracking.",
                },
                1,
            )

        os.makedirs(os.path.dirname(output_path), exist_ok=True)

        device = args.device
        if device == "auto":
            try:
                import torch  # type: ignore

                device = "cuda" if torch.cuda.is_available() else "cpu"
            except Exception:
                device = "cpu"

        crops = resize(
            video_file_path=input_path,
            pyannote_auth_token=hf_token,
            aspect_ratio=(9, 16),
            device=device,
        )

        media_editor = clipsai.MediaEditor()
        media_file = clipsai.AudioVideoFile(input_path)
        media_editor.resize_video(
            original_video_file=media_file,
            resized_video_file_path=output_path,
            width=crops.crop_width,
            height=crops.crop_height,
            segments=crops.to_dict()["segments"],
        )

        emit(
            {
                "ok": True,
                "outputPath": output_path,
                "cropWidth": crops.crop_width,
                "cropHeight": crops.crop_height,
                "segmentCount": len(crops.to_dict().get("segments", [])),
            }
        )
    except Exception as exc:
        emit(
            {
                "ok": False,
                "error": str(exc),
                "traceback": traceback.format_exc()[-1200:],
            },
            1,
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="AutoClip ClipsAI Python Worker")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("status")

    p_find = sub.add_parser("find-clips")
    p_find.add_argument("--video", required=True)
    p_find.add_argument("--min-duration", type=int, default=20)
    p_find.add_argument("--max-duration", type=int, default=56)
    p_find.add_argument("--whisper-model", default="base")
    p_find.add_argument("--device", default="auto")

    p_resize = sub.add_parser("resize")
    p_resize.add_argument("--input", required=True)
    p_resize.add_argument("--output", required=True)
    p_resize.add_argument("--hf-token", default="")
    p_resize.add_argument("--device", default="auto")

    args = parser.parse_args()
    if args.command == "status":
        cmd_status(args)
    elif args.command == "find-clips":
        cmd_find_clips(args)
    elif args.command == "resize":
        cmd_resize(args)


if __name__ == "__main__":
    main()
