import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')

# Find Chapter 11
capture = False
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if 'Глава 11' in t or 'Chapter 11' in t or 'глава 11' in t.lower():
        print(f'=== FOUND Chapter 11 at P{i} ===')
        print(t[:200])
        capture = True
    if capture and i < 10000:
        print(f'{i}: {t[:150]}')
