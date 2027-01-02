# Bilingual

HSK flashcards with spaced repetition. A personal study app that runs on an iPhone with no internet.

- `index.html`, `styles.css`, `app.js`: the app
- `cards/`: one file per HSK level, plus `niche.json` for words outside the syllabus
- `audio/`: native recordings, packed into files (`clips` first, `more` added later; `higher` for HSK 5 and 6 and `highest` for HSK 7–9 download when first needed). [Audio-CMN](https://github.com/hugolpz/audio-cmn) by Chen Wang, Yue Tan, Nicolas Vion and Hugo Lopez, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- `listen.js`, `listen.json`, `sentences.json`: the Listening section. Its audio is `audio/listen*.bin` and `audio/sentences*.bin`, computer voices made with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) (Apache 2.0)
- `progress.js`: study time, streak and calendar
- `sw.js`: saves the app on the phone for offline use. Change `VERSION` whenever a file changes
- `gaps.js`: when each card comes back, built on FSRS
- `fsrs.js`: [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) 5.4.2, MIT licence (`fsrs-LICENSE.txt`)

Study progress is stored on the phone, never here.
