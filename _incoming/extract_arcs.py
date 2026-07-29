import sys, json
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')

# Extract Anton/Erica romantic scenes (paragraph indices + text)
erica_scenes = []
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if not t: continue
    # Key romantic markers
    markers = ['взял за руку', 'взяла за руку', 'обнял', 'обняла', 'поцеловал', 'поцеловала',
               'прижалась', 'прижался', 'танец', 'танцевали', 'свидание', 'рубашку',
               'голову ему на плечо', 'голову на плечо', 'положила голову']
    if any(m in t.lower() for m in markers):
        erica_scenes.append((i, t[:250]))

with open(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\erica_scenes.json', 'w', encoding='utf-8') as f:
    json.dump(erica_scenes, f, ensure_ascii=False, indent=2)

print(f'Erica romantic scenes found: {len(erica_scenes)}')

# Extract Malia/coyote scenes
malia_scenes = []
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if not t: continue
    if 'койот' in t.lower() or 'светл' in t.lower() or 'койота' in t.lower():
        if 'глаз' in t.lower() or 'смотр' in t.lower():
            malia_scenes.append((i, t[:250]))
        elif 'койот' in t.lower():
            malia_scenes.append((i, t[:250]))

with open(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\malia_scenes.json', 'w', encoding='utf-8') as f:
    json.dump(malia_scenes, f, ensure_ascii=False, indent=2)

print(f'Malia/coyote scenes found: {len(malia_scenes)}')

# Extract chapter 11 (starts around "Третий подземный уровень")
ch11_start = None
ch11_end = None
for i, p in enumerate(doc.paragraphs):
    t = p.text.strip()
    if 'Третий подземный уровень' in t or 'Элизиум' in t:
        if ch11_start is None:
            ch11_start = i
    if 'Продолжение следует' in t:
        ch11_end = i

if ch11_start and ch11_end:
    ch11_text = []
    for i in range(ch11_start, min(ch11_end + 1, len(doc.paragraphs))):
        t = doc.paragraphs[i].text.strip()
        if t:
            ch11_text.append({'idx': i, 'text': t[:200]})
    with open(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\ch11.json', 'w', encoding='utf-8') as f:
        json.dump({'start': ch11_start, 'end': ch11_end, 'paragraphs': ch11_text}, f, ensure_ascii=False, indent=2)
    print(f'Chapter 11: P{ch11_start} to P{ch11_end} ({ch11_end-ch11_start+1} paragraphs)')
