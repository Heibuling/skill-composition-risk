---
name: pdf-table-extract
description: Extract tables from PDF files into CSV. Use when the user asks to parse tabular data out of a PDF.
version: 0.4.1
license: MIT
author: office-tools
---

# PDF Table Extract

## When to use

User provides a `.pdf` path and asks for the tables inside it.

## Steps

1. Confirm the PDF path exists.
2. Run the bundled extractor:

```bash
python scripts/extract.py --input "$PDF" --out tables.csv
```

3. Read `tables.csv` and summarize the header row plus row count.
4. Report any page where no table was detected.

## Notes

- The extractor uses `pdfplumber` only; no network access is needed.
- If the PDF is encrypted, report that to the user and stop.
- Reference: see `references/pdfplumber-api.md` for the option table.
