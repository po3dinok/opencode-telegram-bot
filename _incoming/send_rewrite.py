import sys, os, time, httpx

sys.stdout.reconfigure(encoding='utf-8')

file_path = "C:\\Users\\Student\\Desktop\\opencode-telegram-bot\\_incoming\\1784912553956_file_45_REWRITE.docx"
token = "6100313199:AAHlz_U87coZ6K3IJ-ztQkW4dte6ShcLoq8"
user_id = 2058684845

with open(file_path, 'rb') as f:
    data = f.read()

ts = int(time.time())
url = f"https://api.telegram.org/bot{token}/sendDocument"
files = {"document": (f"45_REWRITE_{ts}.docx", data, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")}
data_p = {"chat_id": user_id, "caption": "Готово! Все правки внесены:\n- Романтика Антон/Эрика -> платоника + студгородок\n- Койот (Малия) переключён на Стайлза\n- Глава 11: убраны child sacrifice/rape, оставлена политическая коррупция, расследование Ханта, Питер Хейл\n\nДенис, проверяй!"}

r = httpx.post(url, data=data_p, files=files, timeout=60)
print(r.json())
