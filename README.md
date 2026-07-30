# ShadowLine

ShadowLine is a local-first English listening and shadowing workspace. Import an English audio file and its matching PDF transcript, align the text with on-device speech recognition, practise sentence by sentence, and keep a vocabulary notebook without uploading study materials to an application server.

## Features

- Multiple local study projects
- Audio and PDF import
- In-browser PDF text extraction and editing
- On-device Whisper speech recognition
- Automatic sentence timestamp alignment
- Sentence playback, automatic pause, replay, speed control, and timestamp adjustment
- Cross-project vocabulary notebook
- Optional online dictionary lookup via the public Dictionary API
- Local backup export and import
- Responsive desktop and mobile layout

## Privacy model

Study projects, uploaded files, timestamps, progress, and notes are stored in the browser with IndexedDB. Speech recognition runs in the browser. The model and PDF parser are downloaded from public CDNs when first needed and may be cached by the browser.

The **查释义** action sends only the selected word to `dictionaryapi.dev`. No uploaded audio, PDF, transcript, progress, or personal note is sent with that request.

## Requirements

- Node.js 22.13 or newer
- pnpm
- A modern Chromium, Firefox, or Safari browser
- Sufficient free browser storage for audio files and speech models

## Run locally

```bash
pnpm install
pnpm dev
```

Open the local URL printed in the terminal.

## Build and test

```bash
pnpm build
pnpm test
```

## How local recognition works

The browser downloads `onnx-community/whisper-tiny.en` through Transformers.js when recognition is first requested. Audio is decoded and resampled to 16 kHz locally. The recognised chunks are matched against sentences extracted from the PDF. If the model cannot load, ShadowLine falls back to proportional sentence timing so the user can continue and manually adjust boundaries.

## Data and copyright

This repository intentionally contains no sample audio, PDF, or copyrighted transcript. Users are responsible for ensuring they have permission to use imported materials.

Do not commit personal study files. The included `.gitignore` excludes common audio, PDF, backup, and local-data files.

## Current limitations

- The first model download can be large and requires an internet connection.
- Recognition speed depends on the device.
- Scanned PDFs without a text layer require OCR before import.
- Dictionary lookup requires internet access.
- Browser storage is device- and browser-profile-specific; export backups regularly.

## Contributing

Issues and pull requests are welcome. Please keep the project local-first and avoid adding copyrighted example materials, private data, or service credentials.

## License

MIT
