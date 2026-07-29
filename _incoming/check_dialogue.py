import sys
sys.stdout.reconfigure(encoding='utf-8')

from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45.docx')

print('=== SCANNING DIALOGUE PUNCTUATION ===')
print()

issues = []
for i, p in enumerate(doc.paragraphs):
    text = p.text.strip()
    if not text or not text.startswith('\u2014'):
        continue
    
    # Check: dialogue with author words after closing dash
    # Pattern: \u2014 Реплика, \u2014 сказал он.
    if '\u2014' in text[1:]:
        parts = text.split('\u2014')
        if len(parts) >= 3:
            dialog = parts[1].rstrip()
            author = parts[2].lstrip()
            if dialog and dialog[-1] not in '.,!?;:\u2026':
                issues.append((i, f'Missing punct before \u2014: "...{dialog[-20:]}\u2014{author[:30]}"'))

for idx, desc in issues[:15]:
    print(f'  P{idx}: {desc}')

if not issues:
    print('No major dialogue punctuation issues found')
else:
    print(f'\nTotal: {len(issues)} issues found')

# Now scan for real tense-mix in chapter 11
print()
print('=== REAL TENSE SCAN (chapter 11) ===')
print()

# Read specific paragraphs from chapter 11 and look for actual narrative tense shifts
# This is best done by reading specific paragraphs carefully

# Check paragraph 4543 area (original numbering) - flagged as "future tense in past narrative"
for idx in range(4535, 4550):
    if idx < len(doc.paragraphs):
        text = doc.paragraphs[idx].text.strip()
        if text:
            # Check for future tense constructions used as narrative (not dialogue)
            has_future = any(w.endswith(('ут', 'ют', 'ет', 'ит')) and not w.startswith('\u2014') 
                           for w in text.split())
            # Check for authoritative commentary style (valid stylistic choice)
            print(f'  P{idx}: {text[:150]}')
            print()
