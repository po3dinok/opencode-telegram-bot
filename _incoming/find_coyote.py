import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')

# Find Malia/coyote mentions
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if any(w in t.lower() for w in ['малия', 'койот', 'койота', 'койоту', 'койотом', 'coyote', 'теля']):
        print(f'=== P{i} ({len(t)} chars) ===')
        print(t[:250])
        print()
