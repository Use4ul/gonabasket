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
