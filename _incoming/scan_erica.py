import sys, re
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')

print('=== ANTON + ERICA scenes ===')
for i, p in enumerate(doc.paragraphs):
    t = p.text.lower()
    if 'эрик' in t and ('тони' in t or 'антон' in t or 'триффин' in t):
        print(f'P{i}: {p.text.strip()[:200]}')
        print()
