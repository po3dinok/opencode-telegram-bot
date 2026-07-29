import sys, json
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')

# 1. Extract full text of Anton/Erica romantic scenes for context
romantic_paras = {}
for idx in [895, 1079, 1086, 1096, 1276, 1297, 1308, 1330, 1366, 1371, 1744, 1759, 1776, 1841, 1906, 1910, 2102, 2103, 2106, 2167, 2506, 2588, 2589, 3834, 4444]:
    if idx < len(doc.paragraphs):
        t = doc.paragraphs[idx].text.strip()
        if t:
            romantic_paras[str(idx)] = t

with open(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\romance_context.json', 'w', encoding='utf-8') as f:
    json.dump(romantic_paras, f, ensure_ascii=False, indent=2)
print(f'Romance context: {len(romantic_paras)} paragraphs')

# 2. Extract Malia/coyote scenes (outside ch11)
malia_paras = {}
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if not t: continue
    if i < 2193 or i > 4729:  # outside chapter 11
        if 'койот' in t.lower():
            malia_paras[str(i)] = t[:300]

with open(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\malia_context.json', 'w', encoding='utf-8') as f:
    json.dump(malia_paras, f, ensure_ascii=False, indent=2)
print(f'Malia context: {len(malia_paras)} paragraphs')

# 3. Full chapter 11 text
ch11_text = {}
marker_found = False
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if 'Третий подземный уровень' in t:
        marker_found = True
    if marker_found and t:
        ch11_text[str(i)] = t
    if marker_found and 'Продолжение следует' in t:
        break

with open(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\ch11_full.json', 'w', encoding='utf-8') as f:
    json.dump(ch11_text, f, ensure_ascii=False, indent=2)
print(f'Chapter 11: {len(ch11_text)} paragraphs')
