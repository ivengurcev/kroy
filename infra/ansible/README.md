# Развёртывание Kroy на VPS

Ansible запускает отдельный Kroy Nginx от пользователя приложения. Системный
Nginx принимает публичные подключения, а Kroy Nginx обслуживает сайты.
SNI-маршрутизация включается отдельным этапом [миграции](#миграция-на-sni-маршрутизацию).

Хост задаётся переменной `KROY_REMOTE_HOST`; файл `inventory` — исполняемый
скрипт, который читает её для Ansible. Без переменной inventory завершается
ошибкой.

При необходимости переопределите `kroy_root`, `kroy_user` и `kroy_group` через `-e`.
Для `oysite.ru` и `*.oysite.ru` оставьте стандартный список `kroy_domains`.
Bootstrap идемпотентно создаёт системную группу, пользователя без интерактивного shell, рабочий
каталог и runtime-каталоги с правильным владельцем. Пользователь SSH-подключения
добавляется в группу Kroy, а каталоги получают setgid и права `2770`, поэтому
переданные им файлы наследуют группу `kroy` и доступны сборщику `kroy`.
Существующий пользователь и каталоги не пересоздаются и не удаляются.

Bootstrap устанавливает системные зависимости: Nginx с `libnginx-mod-stream`,
PostgreSQL, `rsync`, `acl` и `python3-psycopg2`. Поддерживается Ubuntu 24.04 x86_64. Bootstrap и
deploy читают точную версию Bun из `packageManager` в корневом `package.json`.
Если `/usr/local/bin/bun` отсутствует или версия отличается, Ansible скачивает
Linux x64 baseline из официального релиза Bun, сверяет архив с опубликованным
`SHASUMS256.txt` и проверяет версию перед заменой бинарника.

Для загрузки документов до 10 МБ нужны обновлённый системный reverse proxy
из deploy и актуальная сгенерированная конфигурация Nginx сайта.

Для первоначального выпуска сертификата `oysite.ru` и `*.oysite.ru` используйте
отдельный playbook после настройки DNS-записи `_acme-challenge.oysite.ru`:

```bash
ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-https.yml -K \
  -e acme_dns_credentials_path="$HOME/.config/kroy/acme-dns.json"
```

Certbot использует существующий аккаунт Let's Encrypt без обязательного email.
Учётные данные acme-dns передаются только во время этого запуска, сохраняются
на VPS с правами `0600` и не выводятся в лог. Обычный deploy не требует
локального файла секретов. После успешного выпуска подключается HTTPS и HTTP
начинает перенаправляться на HTTPS. Certbot использует deploy-hook:
конфигурация системного Nginx проверяется через `nginx -t` и затем
перезагружается. Существующий Certbot timer выполняет автоматическое продление.
До получения сертификата HTTPS-конфигурация не включается.

Локально нужны Ansible с коллекциями `ansible.posix` и `community.postgresql`,
SSH-доступ и `rsync`. Установите коллекции:

```bash
ansible-galaxy collection install -r infra/ansible/requirements.yml
```

Bootstrap настраивает отдельный `kroy-nginx` и системный reverse proxy,
не перезаписывая основной `nginx.conf` и не затрагивая другие
приложения сервера или конфигурацию PostgreSQL. Выпуск TLS-сертификатов остаётся
отдельной задачей `kroy-https.yml`. Пользователь берётся из настроек Ansible,
inventory или `~/.ssh/config`. После bootstrap переподключитесь по SSH, чтобы обновилось
членство в группе. Bootstrap устанавливает защищённый запускатель
`/usr/local/sbin/kroy-run` и узкое правило sudoers, разрешающее SSH-пользователю
запускать только скрипты Kroy от имени `kroy`. Отдельное правило разрешает
без пароля только `start`/`restart` для `kroy-app` и `start`/`reload` для
`kroy-nginx`.
Изменения правил sudoers применяются через bootstrap. Для обновления Bun,
системных файлов и сервисов deploy использует Ansible `become`. В интерактивном
терминале `bun run deploy app` по умолчанию запрашивает пароль через Ansible.
Если `become` уже настроен без запроса пароля, задайте
`ANSIBLE_BECOME_ASK_PASS=false`. Неинтерактивный запуск использует настроенный
в Ansible способ эскалации.

Только Bun можно установить отдельно, не запуская остальную настройку сервера:

```bash
ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-bootstrap.yml -K \
  --tags bun-install
```

Обновление Bun не обращается к APT: архив распаковывает системный Python.

Для первоначальной настройки сервера, PostgreSQL и `.env` выполните bootstrap:

```bash
ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-bootstrap.yml -K \
  -e kroy_root=/srv/kroy \
  -e kroy_user=kroy
```

После bootstrap выполните первый deploy приложения из локального checkout Kroy:

```bash
export KROY_REMOTE_HOST=user@example.org
bun run deploy app
```

Эквивалентный прямой вызов Ansible:

```bash
ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-deploy.yml -K \
  -e kroy_root=/srv/kroy \
  -e kroy_user=kroy
```

Обычный deploy обновляет оба systemd unit-файла, защищённый runner и управляемый
системный reverse proxy. Unit `kroy-app` задаёт `NODE_ENV=production`; Ansible
перечитывает unit-файлы systemd после установки и перезапускает приложение после
миграций. Не задавайте `NODE_ENV` в серверном `.env`: `EnvironmentFile` имеет
приоритет над `Environment`. На чистом сервере `kroy-nginx` запускается при первом
deploy после генерации конфигурации. При последующих deploy изменение его unit
вызывает перезапуск, а изменение контрольной суммы конфигурации — reload.
Системный Nginx перечитывает изменённую конфигурацию после `nginx -t`.
После включения SNI-маршрутизации обычный deploy и `kroy-https.yml` сохраняют
новую конфигурацию системного прокси. Повторный запуск `kroy-domain-edge.yml`
применяет изменения её шаблонов; при неизменных файлах и активных слушателях
перезагрузки нет.

## Переключение oysite.ru с заглушки на опубликованный сайт

1. Пока системный Nginx отдаёт заглушку, создайте сайт с доменом `oysite.ru`
   (если домен уже привязан, используйте существующий сайт):

   ```bash
   bun run remote site:create oysite oysite.ru Oysite
   ```

   Для доступа к редактору до переключения можно привязать свободный поддомен,
   который уже обслуживается wildcard DNS и прокси. Например:

   ```bash
   bun run remote site:domain:add oysite staging.oysite.ru
   bun run deploy site oysite
   ```

   Откройте `https://staging.oysite.ru/admin` с учётной записью, имеющей доступ к
   сайту, наполните главную и укажите `oysite.ru` основным доменом в настройках
   SEO. Снова выполните `bun run deploy site oysite`. Если используете существующий
   сайт, подставьте его slug.
2. На VPS проверьте, что внутренний Nginx отдаёт опубликованную главную для
   `oysite.ru`: `curl -fsS -H 'Host: oysite.ru' http://127.0.0.1:8080/`.
   Проверьте содержимое ответа. Сохраните копии существующих
   `/etc/nginx/conf.d/oysite-kroy.conf` и `/etc/nginx/conf.d/oysite-placeholder.conf`
   вне каталогов, подключаемых Nginx. В выводе `sudo nginx -T` убедитесь, что эти
   имена не объявлены в сторонних виртуальных хостах.
3. Только после этого запустите переключение:

   ```bash
   ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-nginx.yml -K
   ```

   Используйте те же настройки `kroy_root` и `kroy_user`, что и при bootstrap.
   Bootstrap и `kroy-https.yml` также импортируют этот playbook: не запускайте
   их с новой конфигурацией до проверки опубликованного сайта. Обычный deploy
   сохраняет заглушку и пропускает обновление reverse proxy, пока она установлена.
   Отдельный запуск playbook удаляет старый vhost заглушки, затем проверяет и
   перезагружает системный Nginx.
   Сертификат, продление и DNS для переключения менять не нужно.
4. Проверьте `https://oysite.ru/` и действующий поддомен `*.oysite.ru`. Если
   требуется откат, восстановите оба сохранённых конфига, выполните
    `sudo nginx -t` и `sudo systemctl reload nginx`. Файлы прежней заглушки
    в `/var/www/oysite` остаются на месте для отката.

## Миграция на SNI-маршрутизацию

| Публичный вход | Назначение |
|---|---|
| TCP `:443`, SNI `oysite.ru` и `*.oysite.ru` | Системный TLS `127.0.0.1:8443` → Kroy HTTP `127.0.0.1:8080` |
| TCP `:443`, другой или отсутствующий SNI | Kroy TLS `127.0.0.1:8444`, без завершения TLS на внешнем прокси |
| HTTP `:80`, `/.well-known/acme-challenge/<token>` для доменов Kroy | Системный Nginx, webroot `/var/www/kroy-acme` |
| HTTP `:80`, прочие запросы к `oysite.ru` и `*.oysite.ru` | Перенаправление на HTTPS |
| HTTP `:80`, прочие запросы к собственным доменам | Kroy HTTP `127.0.0.1:8080`; неизвестный сайт возвращает 404 |

На обоих внутренних TLS-слушателях PROXY protocol принимается от системного
Nginx через loopback. Системный HTTP-прокси передаёт адрес клиента и схему по
доверенному соединению `127.0.0.1:8080`, удаляя клиентские `Forwarded`,
`X-Forwarded-For`, `X-Forwarded-Host` и заменяя `X-Real-IP` и
`X-Forwarded-Proto`. Внутренние порты не публикуются; `127.0.0.1` —
доверенная граница между процессами на VPS. Не добавляйте другие источники
PROXY protocol или доверенных HTTP-заголовков.

Сертификат Oysite остаётся в `/etc/letsencrypt/live/oysite.ru`, Certbot
сохраняет DNS-01, timer и deploy-hook. Wildcard-сертификат покрывает один уровень
поддоменов. На этапе 1 дефолтный слушатель Kroy TLS отклоняет рукопожатия:
записи доменов и опубликованные релизы сами по себе не подключают HTTPS.
HTTP-01 доступен без работающего Kroy; playbook не запрашивает сертификаты.
При недоступности Kroy Nginx `https://oysite.ru` отдаёт статическую страницу
`503` с `Retry-After`, а HTTP продолжает перенаправлять на HTTPS.

### Применение

1. Проверьте процедуру на staging. На VPS должны работать оба экземпляра Nginx,
   существующий прокси `oysite-kroy.conf` и действующий сертификат Oysite.
   Выполните обычный deploy текущей версии Kroy: в основном конфиге Kroy
   должен появиться include для `/etc/nginx/kroy-domain-edge/kroy-tls.d/*.conf`.
   Не запускайте одновременно публикацию, deploy, обновление Nginx или
   продление сертификатов.
2. Сохраните `/etc/nginx/nginx.conf` и `/etc/nginx/conf.d/oysite-kroy.conf`
   вне подключаемых каталогов. Проверьте `sudo nginx -T` и
   `sudo ss -ltnp '( sport = :80 or sport = :443 or sport = :8080 or sport = :8443 or sport = :8444 )'`.
   Миграция рассчитана на Ubuntu Nginx с IPv4 и IPv6 и владельцем публичного
   `:443` — прокси Oysite. При стороннем слушателе на этих TLS-портах или уже
   существующем блоке `stream` сначала согласуйте отдельную схему для него.
   Playbook останавливается при конфликте, не переносит сторонние HTTPS-vhost.
   На `:80` существующие именные и regex-vhost сохраняют приоритет; запрос к
   незанятому DNS-имени передаётся Kroy. Прежний HTTP default-vhost остаётся для
   остальных запросов, например по IP.
3. Примените playbook с теми же `kroy_root` и `kroy_user`, что и при bootstrap:

   ```bash
   ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-domain-edge.yml -K
   ```

   Playbook устанавливает и включает `libnginx-mod-stream`, оставляет резервную
   копию прежнего прокси в `/var/lib/kroy-domain-edge/`, проверяет конфигурации
   обоих экземпляров (`nginx -T`, Kroy — от имени `kroy_user`) перед reload и
   проверяет слушатели после него. При ошибке восстанавливает предыдущие файлы
   и перечитывает их в затронутых экземплярах.
4. На staging проверьте HTTPS для корня и рабочего поддомена Oysite, поведение
   стороннего HTTP-vhost и HTTP своего тестового домена. Положите тестовый
   файл в `/var/www/kroy-acme/.well-known/acme-challenge/`, проверьте его по HTTP
   для Oysite и тестового домена и удалите после проверки. При остановленном
   `kroy-nginx` проверьте тот же URL и `503` на `https://oysite.ru`, затем
   запустите службу. HTTPS без настроенного сертификата собственного домена
   должен завершаться отказом TLS.

### Откат

```bash
ansible-playbook -i infra/ansible/inventory infra/ansible/kroy-domain-edge.yml -K \
  -e kroy_domain_edge_rollback=true
```

Откат удаляет управляемые подключения и восстанавливает сохранённый
`oysite-kroy.conf` с прямым TLS на `:443`. Модуль stream, содержимое webroot
и настройки Certbot остаются на месте. Если playbook был прерван и не может
сделать откат, восстановите сохранённый `oysite-kroy.conf` и удалите два блока
`KROY DOMAIN EDGE` из `/etc/nginx/nginx.conf` (или восстановите его копию, если
после миграции файл не менялся). Уберите
`/etc/nginx/kroy-domain-edge/stream.conf` и
`/etc/nginx/kroy-domain-edge/kroy-tls.d/default.conf` из рабочих путей.
Проверьте обе конфигурации и выполните `systemctl reload nginx` и
`systemctl reload kroy-nginx` (если он запущен).

### Локальные конфигурационные тесты

Нужны Bun, Python 3 с Jinja2, OpenSSL и Nginx с совместимым модулем
`libnginx-mod-stream`. Запуск из корня проекта:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infra/ansible/tests -v
```

Если модуль распакован отдельно, задайте `NGINX_STREAM_MODULE` — полный путь
к `ngx_stream_module.so`. Тесты используют временные файлы, тестовые
сертификаты и высокие локальные порты.

## Данные и deploy

Bootstrap создаёт роль PostgreSQL `kroy` с `LOGIN`, базу `kroy` и файл
`/srv/kroy/.env` с правами `0600`. Пароль базы и `AUTH_SECRET` генерируются
только при первом запуске. Существующий `.env` не перезаписывается; если роль
базы отсутствует, она восстанавливается с паролем из этого файла.

`kroy-deploy.yml` не выполняет provisioning, не обращается к APT и не обновляет
Ubuntu, PostgreSQL или другие системные пакеты. `kroy-provision.yml` остаётся
совместимой точкой входа для начального bootstrap.

Перед deploy на локальной машине выполняются `bun install --frozen-lockfile` и
`bun run vyaz:build`. Можно использовать любую локальную версию Bun, с которой
эти команды проходят; точное совпадение требуется только на VPS.
Через rsync передаются исходники и сборка `dist`. Данные передаются напрямую от
пользователя SSH-подключения. Исключаются `.git`
(в том числе внутри субмодулей), `.env` и `.env.*`, `dist/sites`, конфигурации
`dist/kroy/nginx`, `data/`, все локальные `node_modules`, логи и `infra/ansible/`.
`--delete` и `--chown` не используются: серверные данные и конфигурации
сохраняются.
На VPS защищённый runner от имени `kroy` выполняет
`bun install --frozen-lockfile` до миграций. Существующие `.env`, PostgreSQL
данные, опубликованные релизы, медиа и Nginx-конфиги остаются вне синхронизации.

Deploy проверяет импорт Vyaz, выполняет `bun run db:migrate` через защищённый
запускатель от имени `kroy`, затем перезапускает приложение и проверяет
активное состояние сервиса.

После первого применения проверьте сервис:

```bash
systemctl status kroy-app kroy-nginx
systemctl is-enabled kroy-app kroy-nginx
```

После deploy приложения публикация отдельного сайта выполняется локально одной
командой:

```bash
bun run deploy site demo
```

Команда использует `KROY_REMOTE_HOST`. На VPS защищённый запускатель выполняет
единый `site:publish` от пользователя `kroy`; команда сама собирает и публикует
сайт, а при ошибке сборки переключение релиза не начинается. Sudo разрешён
только для запускателя и только без запроса пароля.
