import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')

# Verify key spots
spots = [4529, 4533, 4547, 4554, 4627, 4628, 4635, 4636, 4659, 4728]
for k in spots:
    if k < len(doc.paragraphs):
        t = doc.paragraphs[k].text.strip()
        print(f'=== P{k} ===')
        print(t[:200])
        print()

# Count total paragraphs
print(f'Total paragraphs: {len(doc.paragraphs)}')

# Verify file size
import os
size = os.path.getsize(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')
print(f'File size: {size} bytes')
