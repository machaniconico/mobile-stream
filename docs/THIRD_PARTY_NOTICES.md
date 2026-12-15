# Third-Party Notices

This file lists third-party source code vendored in this repository and the
license terms that apply to it. The pinned upstream revisions and per-file
SHA-256 digests are recorded in `third_party/signalsmith/VENDORED.json`.

- Android builds compile and package the Signalsmith code in
  `liblivecaster_voice_pitch.so` with
  `-PliveCasterVoicePitchSignalsmithEnabled=true` (default OFF).
- iOS builds compile the Signalsmith code only into
  `MobileLiveCasterBroadcastUpload.appex` with
  `LIVECASTER_VOICE_PITCH_SIGNALSMITH_ENABLED=YES` (default `NO`).

Builds with the corresponding flag OFF do not contain this code.

## Signalsmith Stretch

- Version: 1.4.0 (commit `a670068d9aeb64913331d5cc29337b19a457a7df`)
- URL: https://github.com/Signalsmith-Audio/signalsmith-stretch
- Location: `third_party/signalsmith/signalsmith-stretch/`
- License: MIT

```text
MIT License

Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Signalsmith Linear

- Version: 0.6.6 (commit `7bb1c8f36794d6980080ce817c91f8da8fe56a66`)
- URL: https://github.com/Signalsmith-Audio/linear
- Location: `third_party/signalsmith/signalsmith-linear/`
- License: MIT

```text
MIT License

Copyright (c) 2025 Signalsmith Audio

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
