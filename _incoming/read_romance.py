import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')

# Read key romance paragraphs
keys = [628, 895, 1079, 1086, 1096, 1276, 1297, 1308, 1330, 1366, 1371, 1744, 1759, 1776, 1841, 1906, 1910, 2102, 2103, 2106, 2167, 2506, 2588, 2589, 3834, 4444, 1467, 1502]
for k in keys:
    if k < len(doc.paragraphs):
        t = doc.paragraphs[k].text.strip()
        if t:
            print(f'=== P{k} ({len(t)} chars) ===')
            print(t[:300])
            print()
