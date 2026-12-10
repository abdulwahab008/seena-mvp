# Fonts that ship with the app

`NotoNastaliqUrdu-Regular.ttf` is the Urdu face every PDF is printed with (challans, report cards,
certificates, payslips, timetables). It is read by `lib/pdf/font.ts`, checked for missing characters
before each document is rendered, and embedded in the PDF.

It is committed on purpose. The hosting platform has no fonts of its own, so without this file Urdu
text in a PDF prints as empty boxes. `next.config.mjs` ships it with every route that can produce a
PDF.

| | |
|---|---|
| Family | Noto Nastaliq Urdu, Regular |
| Version | 3.007 |
| Source | Google Fonts (`fonts.gstatic.com/s/notonastaliqurdu/v23`) |
| SHA-256 | `b6f46e3874b4b72b46aaf6a7cbf57b38664755caafd0824f1172743df3b232cb` |
| Licence | SIL Open Font License 1.1, see `OFL.txt` |

To use a different copy on one machine, set `ACADEMY_NASTALIQ_FONT_PATH` to its path.
