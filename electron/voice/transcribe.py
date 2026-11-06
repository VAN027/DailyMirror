"""Read one 16 kHz PCM recording from stdin; never persist audio or transcripts."""
import json
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    model = Path(sys.argv[1])
    samples = np.asarray(json.load(sys.stdin), dtype=np.float32) / 32768.0
    recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(model / "model.int8.onnx"),
        tokens=str(model / "tokens.txt"),
        num_threads=2,
        use_itn=True,
        provider="cpu",
    )
    stream = recognizer.create_stream()
    stream.accept_waveform(16000, samples)
    recognizer.decode_stream(stream)
    print(json.dumps({"text": stream.result.text}, ensure_ascii=False))


if __name__ == "__main__":
    main()
