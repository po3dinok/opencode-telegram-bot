import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')

# Fix P1307: missing comma before closing dash
p = doc.paragraphs[1307]
old = p.text
print('BEFORE:', repr(old[:120]))
new = old.replace('—Ещё не пришёл. Он мне звонил—сказал,', '—Ещё не пришёл. Он мне звонил, —сказал,')
print('AFTER:', repr(new[:120]))
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    print('FIXED')
else:
    print('NO MATCH')

doc.save(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')
print('SAVED')
