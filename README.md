# Го на баскет

Архив для сервера: `dist/basket.tar.gz`. Базы в нём нет. Каталог `data/` на сервере не удалять.

Нужен Node.js 22.5 или новее.

## Собрать и занести архив

На своём компьютере:

```bash
npm run build
scp dist/basket.tar.gz user@СЕРВЕР:~/basket.tar.gz
```

На сервере узнай, откуда запущен процесс:

```bash
pm2 describe basket | egrep 'exec cwd|script path|status'
```

Зайди в каталог из `exec cwd` (часто `~/basket` или `/root/basket`) и распакуй архив сюда:

```bash
cd ~/basket
tar -xzf ~/basket.tar.gz --strip-components=1
ls weekdays/index.js static/index.html
npm ci --omit=dev
pm2 restart basket --update-env
pm2 logs basket --lines 30
```

Если `weekdays/index.js` нет, ты не в той папке:

```bash
pm2 list
pm2 describe basket
```

## Первый запуск

Слова входа разные. Каждое до 80 символов.

```bash
cd ~/basket
pm2 delete basket
BASKET_WORD='слово-участников' \
BASKET_ADMIN_PASSWORD='слово-админа' \
pm2 start server.js \
  --name basket \
  --node-args="--disable-warning=ExperimentalWarning"
pm2 save
```

Без pm2:

```bash
cd ~/basket
BASKET_WORD='слово-участников' BASKET_ADMIN_PASSWORD='слово-админа' npm start
```

Сайт слушает порт `8080`. Другой порт: `BASKET_PORT`.

База создаётся сама: `data/basket.db`. Ключ подписи куки — `data/secret.key`. Оба файла переживают распаковку архива, пока не удалять `data/`.

## HTTPS и прокси

Куки входа ставятся с флагом `Secure`, поэтому сайт должен открываться по HTTPS. Без этого браузер не запомнит вход. Перед приложением ставится прокси (nginx или Caddy), который принимает HTTPS и передаёт запросы на `127.0.0.1:8080`.

Прокси должен передавать адрес посетителя, иначе в журнале у всех будет `127.0.0.1`, а ограничение попыток входа станет общим для всех. Для nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

После правки: `sudo nginx -t && sudo systemctl reload nginx`. Caddy (`reverse_proxy 127.0.0.1:8080`) передаёт адрес сам.

Если перед сервером стоит Cloudflare, запусти с `BASKET_IP_HEADER=cf-connecting-ip`. Другим заголовкам с адресом приложение не верит: их может подделать кто угодно.

Чтобы снаружи нельзя было зайти на порт 8080 мимо прокси, запускай с `BASKET_HOST=127.0.0.1`.

## Часовой пояс

«Сегодня» и месяц абонемента считаются по Москве, даже если сервер живёт в UTC. Другой пояс: `BASKET_TZ`, например `BASKET_TZ=Asia/Yekaterinburg`.

## Защита входа

После 20 неверных паролей с одного адреса вход с него закрыт на 15 минут. Счёт хранится в памяти и сбрасывается при перезапуске.

Запросы к несуществующим адресам (обычно это боты ищут `/wp-login.php`, `/.env` и т. п.) получают 404 и в журнал не попадают.

## База

Схема базы обновляется сама при запуске. Номер версии хранится в `PRAGMA user_version`. Перед обновлением на сервере полезно сделать копию: `cp data/basket.db data/basket.db.bak`.
