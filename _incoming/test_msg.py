import httpx, sys
sys.stdout.reconfigure(encoding='utf-8')

token = '6100313199:AAHlz_U87coZ6K3IJ-ztQkW4dte6ShcLoq8'

# Try text message first
url = f'https://api.telegram.org/bot{token}/sendMessage'
r = httpx.post(url, json={'chat_id': 2058684845, 'text': 'Тест от OpenCode — файл должен быть выше. Видишь это сообщение?'}, timeout=30)
print('Test msg:', r.json())
