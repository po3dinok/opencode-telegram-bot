import sys
sys.stdout.reconfigure(encoding='utf-8')
from docx import Document

doc = Document(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')
changes = []

# ============================================================
# P116-P128: First encounter - keep but make less "bonding"
# The coyote guides Anton out of the forest. This is fine as a one-time magical guide.
# But remove the sense of personal connection.
# ============================================================
p = doc.paragraphs[116]  # "На другом берегу озера... стоял койот"
old = p.text
new = old.replace(
    'Она не двигалась. Просто смотрела на него — и в этом взгляде было что-то, от чего',
    'Она не двигалась. Просто смотрела на него — и было в этом взгляде что-то настороженное, изучающее, от чего'
)
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P116: изменён взгляд (настороженный)')

p = doc.paragraphs[119]  # "Антон стоял голый, мокрый и безоружный..."
# Keep as-is — he follows her out of necessity, that's fine

p = doc.paragraphs[126]  # "Койот стояла у последнего дерева..."
old = p.text
new = old.replace(
    'и в глубине их Антону почудилось что',
    'и в глубине их Антону почудилось что-то вроде приглашения — или просто любопытство дикого зверя,'
)
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P126: приглашение → любопытство')

# ============================================================
# P346-P359: Daily visits — REMOVE the bonding ritual with Anton
# Replace with: coyote appears to STILES instead, Stiles develops a connection
# ============================================================
p = doc.paragraphs[346]  # "Койот появился на следующее утро..."
old = p.text
new = 'Стайлз впервые заметил койота через пару дней после той ночи, когда Антон выбрался из леса.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P346: Антон → Стайлз')

p = doc.paragraphs[349]  # "Она не убежала. Села у кромки леса..."
old = p.text
new = 'Стайлз сидел на ступеньках своего крыльца, листая полицейские сводки на планшете, когда поднял голову и увидел её на опушке. Светлая, поджарая, с глазами, которые светились в сумерках. Она не убежала. Просто смотрела на него, склонив голову набок. Стайлз замер, боясь спугнуть. Койот смотрела на него целую минуту — а потом бесшумно исчезла в подлеске.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P349: Антон-кормёжка → Стайлз-встреча')

p = doc.paragraphs[351]  # "Это стало их ритуалом..."
old = p.text
new = 'На следующую ночь она вернулась. Стайлз, наученный опытом, захватил из дома кусок вяленого мяса. Койот долго колебалась, но потом шагнула ближе, взяла мясо с земли и тут же отступила. Так началось их странное знакомство. Стайлз никому не рассказывал — боялся, что засмеют. Но каждую ночь, когда отец уходил на дежурство, он выходил на крыльцо и ждал. И она приходила.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P351: Антон-ритуал → Стайлз-ритуал')

p = doc.paragraphs[352]  # "Через пару недель Антон попробовал протянуть мясо с руки..."
old = p.text
new = 'Через несколько недель Стайлз решился протянуть мясо с руки. Койот долго смотрела на него, склонив голову набок — точь-в-точь как в их первую встречу, — потом шагнула вперёд и осторожно, едва коснувшись зубами его пальцев, взяла угощение. У Стайлза перехватило дыхание. Он сидел на ступеньках, чувствуя, как тёплое дыхание касается его ладони, и не мог поверить, что это происходит на самом деле.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P352: Антон-рука → Стайлз-рука')

# P354: "У тебя странные друзья, Тони" — change to Sheriff talking to Stiles
p = doc.paragraphs[354]
old = p.text
new = '— Ты опять кормишь эту лису? — спросил как-то шериф, застав Стайлза на крыльце с мясом в руке.\n— Это койот, пап.\n— Тем более.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P354: Беатрис → шериф')

# P359: "Голос Беатрис разорвал тишину, и койот исчезла"
p = doc.paragraphs[359]
old = p.text
new = 'Полицейская сирена, взвизгнувшая где-то в городе, заставила койота вздрогнуть и исчезнуть в лесу. Стайлз проводил её взглядом и улыбнулся.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P359: Беатрис → сирена')

# ============================================================
# P525-P535: Stiles mentions coyote — STRENGTHEN his connection
# ============================================================
p = doc.paragraphs[525]  # "Слушайте, — вдруг сказал Стайлз... — Вы когда-нибудь видели койота вблизи?"
# This is already perfect — Stiles talking about the coyote

p = doc.paragraphs[527]  # "А я видел. Пару недель назад..."
old = p.text
new = '— А я видел. И не раз. — Стайлз замялся, явно не зная, сколько можно рассказать. — Она ко мне приходит. Почти каждую ночь. Сидит на опушке и смотрит.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P527: Стайлз признаётся')

# P528: "Койоты смотрят на людей, — заметил Антон нейтрально."
# Keep — it's fine, Anton is neutral

p = doc.paragraphs[530]  # "Скотт засмеялся. Антон не засмеялся. Внутри у него что-то сжалось..."
old = p.text
new = 'Скотт засмеялся. Стайлз пожал плечами, но что-то в его лице подсказывало — он знает больше, чем говорит. Антон перевёл разговор, но про себя отметил: в Бэкон-Хиллс случайности не бывают. Он решил присмотреться к койоту, о котором говорил Стайлз.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P530: Антон → Стайлз')

p = doc.paragraphs[532]  # "Да ладно тебе! — Стайлз отмахнулся..."
old = p.text
new = '— Да ладно тебе! — Стайлз отмахнулся, но как-то неуверенно. — Это же койот, а не гризли. Может, он вообще ко мне привык.'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P532: ручной → ко мне привык')

p = doc.paragraphs[535]  # "Странный он, — сказал Стайлз Скотту..."
# Keep — it's fine

# ============================================================
# P595: "Слушай, а что это за койот, который к тебе приходит?"
# This is Stiles asking Anton — now needs to be reversed or removed
# ============================================================
p = doc.paragraphs[595]
old = p.text
new = '— Слушай, — Антон понизил голос, — а что это за койот, про которого ты говорил? Ты его знаешь?'
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P595: Стайлз→Антону → Антон→Стайлзу')

# ============================================================
# P609: Anton's thoughts about the coyote — remove
# ============================================================
p = doc.paragraphs[609]
old = p.text
new = old.replace(
    'О койоте, который вывел его к дому. О Беатрис, которая приняла его как внука.',
    'О Беатрис, которая приняла его как внука.'
)
if old != new:
    for r in p.runs: r.text = ''
    p.runs[0].text = new
    changes.append('P609: убрано упоминание койота')

# ============================================================
# P3834: "койоты, и Антон знал, что это не койоты" — leave as generic coyotes
# This is just background atmosphere, fine to keep
# ============================================================

print(f'Changes applied ({len(changes)}):')
for c in changes:
    print(f'  {c}')

doc.save(r'C:\Users\Student\Desktop\opencode-telegram-bot\_incoming\1784912553956_file_45_REWRITE.docx')
print('\nSAVED')