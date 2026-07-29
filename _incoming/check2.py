import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document
doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')

real_issues = []
for i, p in enumerate(doc.paragraphs):
    text = p.text.strip()
    if not text or not text.startswith('\u2014'):
        continue
    if '\u2014' in text[1:] and text.count('\u2014') >= 2:
        parts = text.split('\u2014')
        if len(parts) >= 3:
            dialog = parts[1].strip()
            author = parts[2].strip()
            speech_words = ['сказал','сказала','спросил','спросила','ответил','ответила',
                          'произнёс','произнесла','крикнул','крикнула','прошептал','прошептала',
                          'возразил','заметил','добавил','повторил','хмыкнул','усмехнулся',
                          'вздохнул','начал','говорила','буркнул','отрезала','продолжил']
            first_word = author.split()[0].lower().strip('.,!?;')
            if first_word in speech_words and len(dialog) < 100:
                if not dialog.endswith(',') and not dialog.endswith('!') and not dialog.endswith('?') and not dialog.endswith(';') and not dialog.endswith('.'):
                    real_issues.append((i, f'Missing comma: "\u2014{dialog}\u2014{author[:40]}"'))

print(f'Real dialogue punct issues: {len(real_issues)}')
for idx, desc in real_issues[:10]:
    print(f'  P{idx}: {desc}')
