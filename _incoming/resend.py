import sys, os, time, httpx
sys.stdout.reconfigure(encoding='utf-8')

file_path = 'C:\\Users\\Student\\Desktop\\opencode-telegram-bot\\_incoming\\1784912553956_file_45_REWRITE.docx'
token = '6100313199:AAHlz_U87coZ6K3IJ-ztQkW4dte6ShcLoq8'

# Send to 2058684845 again
url = f'https://api.telegram.org/bot{token}/sendDocument'
with open(file_path, 'rb') as f:
    data = f.read()

ts = int(time.time())
files = {'document': (f'45_REWRITE_{ts}.docx', data, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')}
data_p = {'chat_id': 2058684845, 'caption': 'Файл с правками — переотправка'}

r = httpx.post(url, data=data_p, files=files, timeout=60)
print('Send result:', r.json())

# Check recent updates for chat IDs
url2 = f'https://api.telegram.org/bot{token}/getUpdates'
r2 = httpx.get(url2, timeout=30)
updates = r2.json()
if updates.get('ok'):
    for u in updates.get('result', [])[-5:]:
        msg = u.get('message', {})
        chat = msg.get('chat', {})
        print(f'  Chat: {chat.get("id")} ({chat.get("type")}) — {chat.get("first_name")} @{chat.get("username", "N/A")}')
