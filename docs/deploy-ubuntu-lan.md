# 在 Ubuntu 上跑这个项目（校内网 / 纯 IP）

> 适用：一台校内 Ubuntu 服务器，队友用 `http://<服务器IP>:3000` 访问，不接域名、不做 HTTPS。
> 不适用：要对公网开放、要 HTTPS、要微信扫码登录 —— 那几条都需要备案域名，见文末。

最后更新：2026-12-08

---

## 0. 一句话流程

```bash
sudo apt update && sudo apt install -y git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
git clone https://github.com/kk2372237205-ops/PPTagent.git pptagent
cd pptagent
cp .env.lan.example .env && nano .env      # 填 SERVER_IP、ONLYOFFICE_JWT_SECRET、AI/Codia 密钥、管理员初始密码
docker compose -f docker-compose.lan.yml up -d --build
```

首次构建大约 5–15 分钟（要装依赖并跑 Next 生产构建）。

---

## 1. 服务器要求

| 项 | 最低 | 建议 |
| --- | --- | --- |
| 系统 | Ubuntu 22.04 / 24.04 | 24.04 LTS |
| 内存 | 4 GB | 8 GB（ONLYOFFICE 自己就占 2 GB 左右） |
| 磁盘 | 20 GB | 60 GB 以上（`uploads/` 会一直涨） |
| CPU | 2 核 | 4 核（生图/转码都在本机跑） |
| 网络 | 校内网可达 | 固定 IP 或路由器做 IP 绑定 |

> 内存是硬门槛。ONLYOFFICE DocumentServer 官方要求 2 GB 以上，低于 4 GB 的机器在线编辑会反复崩。

---

## 2. 装 Docker

Ubuntu 上装的是 **Docker Engine**，不是 Windows 上那个 Docker Desktop——两者跑的是同样的镜像和 compose 文件，不需要改任何配置。

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker          # 或退出重新登录，让 docker 组生效
docker version         # 能看到 Server 段说明装好了
docker compose version # 需要 v2.x（自带 compose 插件）
```

如果 `get.docker.com` 拉不动，用阿里云镜像源装，命令见 Docker 官方文档的「Install using the repository」。

---

## 3. 拿代码

```bash
git clone https://github.com/kk2372237205-ops/PPTagent.git pptagent
cd pptagent
git log --oneline -1        # 确认在 main 上
```

仓库目前是**公开**的，`clone` 不需要任何凭据。
如果以后改成私有，服务器上要先配 deploy key 或个人访问 token，否则 `clone` 和 `git pull` 都会失败。

**不要**把 Windows 那台机器上的 `.env`、`prisma/dev.db`、`uploads/` 拷过来——按你的选择，这次用空库。

---

## 4. 配置 .env

```bash
cp .env.lan.example .env
nano .env
```

必须改的三处：

**① `SERVER_IP`** —— 用 `ip addr` 或 `hostname -I` 查，填校内网那个地址：

```bash
SERVER_IP="10.20.73.49"
```

**② `ONLYOFFICE_JWT_SECRET`** —— 随机串，不要用默认值：

```bash
openssl rand -hex 32
```

**③ `EMPLOYEE_BOOTSTRAP_USERNAME` / `EMPLOYEE_BOOTSTRAP_PASSWORD`** —— 空库第一次启动时用它建出第一个平台管理员。密码至少 10 位。账号建好之后可以把这两行删掉。

其余按需填：`AI_TEXT_API_KEY`、`AI_IMAGE_API_KEY`、`CODIA_API_KEY`。

> `SMS_PROVIDER="mock"` 时客户验证码固定 `123456`，只适合内部试用；对外用要接阿里云短信。

---

## 5. 启动

```bash
docker compose -f docker-compose.lan.yml up -d --build
```

国内服务器拉 npm 包慢的话加镜像源：

```bash
docker compose -f docker-compose.lan.yml build --build-arg NPM_REGISTRY=https://registry.npmmirror.com
docker compose -f docker-compose.lan.yml up -d
```

**拉不动 Docker Hub 时**（校园网很常见，报错形如 `dialing registry-1.docker.io:443 ... connection attempt failed`），先把基础镜像从镜像站拉下来再打 tag，或者直接换基础镜像地址：

```bash
# 方式一：先拉再改 tag，之后 build 就走本地缓存
docker pull docker.m.daocloud.io/library/node:22-bookworm-slim
docker tag docker.m.daocloud.io/library/node:22-bookworm-slim node:22-bookworm-slim

# 方式二：直接指定基础镜像
docker compose -f docker-compose.lan.yml build \
  --build-arg NODE_IMAGE=docker.m.daocloud.io/library/node:22-bookworm-slim \
  --build-arg NPM_REGISTRY=https://registry.npmmirror.com

# ONLYOFFICE 镜像同理（compose 里写的是 onlyoffice/documentserver:latest）
docker pull docker.m.daocloud.io/onlyoffice/documentserver:latest
docker tag docker.m.daocloud.io/onlyoffice/documentserver:latest onlyoffice/documentserver:latest
```

镜像站地址可换（`docker.m.daocloud.io`、`dockerproxy.net` 等），只要能把 `library/node` 和 `onlyoffice/documentserver` 拉下来即可。

看启动状态：

```bash
docker compose -f docker-compose.lan.yml ps
docker compose -f docker-compose.lan.yml logs -f app
```

四个容器都应该是 `running`：

| 容器 | 作用 | 端口 |
| --- | --- | --- |
| `*-app-1` | 网站主进程（Next 生产模式） | 3000 |
| `*-agent-worker-1` | 生成 PPT / 美化 PPT / 生图 / 图片炸开 的后台脚本组 | 无 |
| `*-onlyoffice-1` | 在线 PPT 编辑 | 18080 |
| `*-component-extractor-1` | 图片炸开的本地抠图服务 | 无 |

---

## 6. 验证清单

```bash
# 网站
curl -I http://<服务器IP>:3000/                 # 期望 200
# ONLYOFFICE
curl http://<服务器IP>:18080/healthcheck        # 期望 true
# 数据库和文件目录已经初始化
docker compose -f docker-compose.lan.yml exec app ls -la /app/prisma /app/uploads
```

浏览器打开 `http://<服务器IP>:3000/employee`，用第 4 步设的管理员账号登录，然后**先建一个订单**，进去试三件事：

1. 在线编辑：能打开 ONLYOFFICE 编辑器并保存（这一步验证 18080 和 JWT 配置）；
2. 智能模式 → 生图：能出一张图（验证 `AI_IMAGE_*`）；
3. 生成 PPT 或美化 PPT：跑到预览图（验证 `AI_TEXT_*` 和后台脚本）。

如果第 3 步卡在「等待 Worker」，说明 `agent-worker` 容器没起来：

```bash
docker compose -f docker-compose.lan.yml logs --tail=100 agent-worker
```

---

## 7. 官方员工登录怎么配

空库只有 `EMPLOYEE_BOOTSTRAP_*` 建出来的那一个平台管理员。其余同事的账号在 **员工工作台 → 管理控制台**里开通（填姓名、用户名、初始密码）。

平台管理员忘了密码，在服务器上重置：

```bash
docker compose -f docker-compose.lan.yml exec app node scripts/reset-employee-password.mjs --list
docker compose -f docker-compose.lan.yml exec app node scripts/reset-employee-password.mjs <用户名> <新密码>
```

---

## 8. 日常运维

```bash
# 看日志
docker compose -f docker-compose.lan.yml logs -f app
docker compose -f docker-compose.lan.yml logs -f agent-worker

# 只重启网站（改完网页/接口）
docker compose -f docker-compose.lan.yml restart app

# 全部重启
docker compose -f docker-compose.lan.yml restart

# 停止 / 启动
docker compose -f docker-compose.lan.yml down
docker compose -f docker-compose.lan.yml up -d

# 更新代码
git pull
docker compose -f docker-compose.lan.yml up -d --build
```

**备份**（数据库和上传文件都在 Docker 命名卷里，不在项目目录）：

```bash
# 数据库
docker run --rm -v pptagent_wzlcf_database:/data -v $(pwd):/backup alpine \
  tar czf /backup/db-$(date +%F).tar.gz -C /data .
# 上传文件（7 GB 级别，建议直接挂外置盘或用 rsync 到另一台机器）
docker run --rm -v pptagent_wzlcf_uploads:/data -v /mnt/backup:/backup alpine \
  tar czf /backup/uploads-$(date +%F).tar.gz -C /data .
```

卷名前缀是 compose 项目名（默认取目录名），用 `docker volume ls` 确认真实名字。

---

## 9. 常见问题

**队友打不开 `http://IP:3000`**

1. 服务器本机先 `curl -I http://127.0.0.1:3000/`，不通就是容器问题，看 `logs app`；
2. 本机通、别人不通 → 防火墙：`sudo ufw status`，放行 `3000` 和 `18080`；
3. 还不行就是网段不对——确认队友和服务器在同一校内网段。

**在线编辑一直转圈**

- `curl http://<IP>:18080/healthcheck` 不是 `true` → ONLYOFFICE 没起来，内存不够是最常见原因；
- 能访问 18080 但编辑器白屏 → 检查 `.env` 里的 `SERVER_IP` 是不是浏览器实际使用的那个地址。`ONLYOFFICE_PUBLIC_URL` 是浏览器加载脚本用的，写成 `localhost` 就只有服务器自己能打开；
- 编辑能打开但不能保存 → `app` 和 `onlyoffice` 的 `ONLYOFFICE_JWT_SECRET` 不一致，改完两边都要重启。

**改了 `.env` 不生效**

`environment:` 里显式写死的变量优先级高于 `env_file`，所以改 `APP_*`、`ONLYOFFICE_*` 这类要在 compose 文件里改；改密钥类（`AI_*`、`CODIA_*`）只要 `restart` 对应容器。

**磁盘满了**

`uploads/` 会随每次生成增长。用 `npm run storage:report` 看占用（在 app 容器里：`docker compose ... exec app node scripts/storage-report.mjs`）。

---

## 10. 安全边界（重要）

- **不要把这个 IP 直接映射到公网**。项目里客户资料、员工账号、AI 密钥全在这台机器上，且现在是 http 明文。
- `.env` 里有全部密钥，权限建议 `chmod 600 .env`，不要提交、不要放群里。
- `EMPLOYEE_LOCAL_BYPASS` 保持 `0`。设成 `1` 会在登录页出现「管理员专用通道」，任何能访问这个 IP 的人点一下就变成平台管理员。
- 要公网访问 + HTTPS + 微信扫码登录，必须走备案域名那条路：用 `docker-compose.production.yml` + `Caddyfile`，并为应用和 ONLYOFFICE 各配一个子域名。

---

## 附：为什么不能直接照搬 Windows 那套

| Windows 上的东西 | Ubuntu 上怎么办 |
| --- | --- |
| `server\start.cmd` / `*.ps1` / `*.vbs` | 不用，改用 `docker compose` |
| Docker Desktop | Docker Engine（同镜像，无需改配置） |
| `.env` 里的 `PDFTOPPM_PATH` 绝对路径 | 留空，镜像里装了 poppler，`pdftoppm` 在 PATH |
| `.env` 里的 `COMPONENT_EXTRACTOR_PYTHON` | 不用，抠图改成独立容器 `component-extractor` |
| `host.docker.internal:3000` | 容器网络里用 `http://app:3000` |
| `prisma/dev.db` 单文件 | 放在 `wzlcf_database` 命名卷里 |
