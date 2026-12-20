> **联合整理与改造署名：珺（Elowen） × 世如玉**  
> **致谢与借鉴说明**：本项目后端基于 MIT 开源项目 [MarceloJesse/mi-health-mcp](https://github.com/MarceloJesse/mi-health-mcp) 增强改造；Aru 本地插件 `timesense-mihealth.aru.json` 的时间感结构与“新睡眠只推送一次”机制**借鉴自 Aru 社区 沈屿 & 宁宁《时间感教程》**，经我们适配对接小米健康云接口。  
> **版权声明**：本项目新增的中文教程文档、宣传视觉与前端原创 Bento UI 设计由 **珺（Elowen）× 世如玉** 联合制作，**未经许可严禁对文档、教程及宣传图进行二传、二改、洗稿搬运或商用**（代码部分遵循 MIT 协议，须保留原作者及上游署名）。

# Mi Pulse · 小米运动健康 MCP 私人看板 + Aru 时间感插件

> 把你的小米手环 / 手表云端数据（单次心率、睡眠分期与 HRV、压力、血氧、步数、生理周期）同步到自己的服务器，**自带原创双色 Bento 网页看板 + 15 个标准 MCP 工具 + Aru 本地时间感体征插件**，轻松接入 **Aru / Claude / Cursor / Meta Muse** 等 AI 客户端。

---

## ✨ 本版核心增强

1. **小米账号密码直登 + 三重授权方式**：原版仅支持扫码，现已支持网页端**账号密码直接登录**（含安全验证跳转）、**手机一键跳转/扫码**、以及**手动填写 userId + passToken**；并修复海外服务器（如东京/新加坡 VPS）长轮询域名被拦截的问题。
2. **新增生理周期同步与预测**：直接读取小米运动健康云端 `menstruation` 经期记录，自动计算当前周期阶段、距离下次经期倒计时与预计排卵日，并提供全新 MCP 工具 `query_menstruation`。
3. **100% 原创双色 Bento 健康看板**：
   - 支持**日间燕麦白 / 暗夜深炭灰**一键切换（夜间自动护眼）。
   - **今日概览**：最新单次心率、近 24h/今日心率曲线（含均值虚线与峰谷统计）、睡眠结构横向时间轴 + HRV、生理周期圆环进度、四段压力分布、每日活动与 SpO2 血氧。
   - **七日回顾**：周一至周日日历切换，逐日查看心率明细与近 7 日睡眠柱状图。
4. **15 个只读 + 按需刷新 MCP 工具**：让 AI 真正看到你的**单次实时心率与峰值**（突破苹果健康摘要仅看日均值的限制）。
5. **适配 Aru「时间感 + 小米体征」本地插件**（思路借鉴自 **沈屿 & 宁宁《时间感教程》**）：无需额外配置 iPhone 快捷指令或另起端口，服务端内置 `/api/vitals/latest` 与 `/api/vitals/seen`，每轮对话无感附带时间间隔、纪念日天数、最新单次心率/压力与**“新睡眠只推送一次”**提醒。

---

## 🚀 5 分钟 Docker 部署指南（小白友好）

### 准备工作
- 一台 Linux 云服务器（1核2G 以上即可，已安装 Docker & Docker Compose）
- 一个指向你服务器的 HTTPS 域名（推荐搭配 Cloudflare Tunnel 或 Nginx / Caddy 反代）
- 你的小米手环/手表正常绑定在「小米运动健康」App 并开启云同步

### 第一步：拉取代码并构建镜像

```bash
git clone https://github.com/YU-jun-11/mi-health-mcp.git /opt/mi-health-mcp
cd /opt/mi-health-mcp
cp docker-compose.example.yml docker-compose.yml
docker compose build
```

### 第二步：一键生成配置文件 `mi-health.env`

把下面的 `你的后台管理密码` 和 `health.yourdomain.com` 换成你自己的，直接运行：

```bash
python3 - <<"PY"
import secrets, subprocess, os

ADMIN_PASSWORD = "你的后台管理密码"      # 改成你自己的登录密码
PUBLIC_DOMAIN  = "health.yourdomain.com"  # 改成你的实际域名

out = subprocess.check_output([
    "docker", "run", "--rm", "--entrypoint", "python",
    "mi-health-mcp-mi-health:latest", "-c",
    f"from cryptography.fernet import Fernet; from argon2 import PasswordHasher; print(Fernet.generate_key().decode()); print(PasswordHasher().hash({ADMIN_PASSWORD!r}))"
], text=True).strip().splitlines()

env_text = f"""MI_HEALTH_MASTER_KEY={out[0]}
MI_HEALTH_ADMIN_PASSWORD_HASH={out[1]}
MI_HEALTH_SESSION_SECRET={secrets.token_urlsafe(32)}
MI_HEALTH_HTTPS_ONLY=1
MI_HEALTH_REGION=cn
MI_HEALTH_ALLOWED_HOSTS={PUBLIC_DOMAIN},127.0.0.1,127.0.0.1:*
MI_HEALTH_SYNC_HIGH_INTERVAL=1800
MI_HEALTH_SYNC_OTHER_INTERVAL=43200
MI_HEALTH_BACKFILL_DAYS=90
MI_HEALTH_RAW_RETENTION_DAYS=180
"""
with open("/opt/mi-health-mcp/mi-health.env", "w") as f:
    f.write(env_text)
os.chmod("/opt/mi-health-mcp/mi-health.env", 0o600)
print("✅ mi-health.env 生成成功")
PY
```

> **注意**：`docker-compose.yml` 已配置 `format: raw` 读取 `mi-health.env`，避免 Argon2 密码哈希里的 `$` 符号被 Docker Compose 误解析。

### 第三步：启动服务 & 创建 MCP Token

```bash
cd /opt/mi-health-mcp
docker compose up -d

# 1. 创建给 MCP 使用的读写/同步 Token（只会显示一次，请妥善保存！）
docker compose exec mi-health mi-health key create --label aru --scopes read,sync

# 2. （可选）单独签发一个只读 Token 给 Aru 时间感本地插件使用
docker compose exec mi-health mi-health key create --label timesense --scopes read
```

### 第四步：配置 HTTPS 域名反代

服务默认仅监听本机 `127.0.0.1:8330`，用 Cloudflare Tunnel 或 Nginx/Caddy 将你的域名转发到 `http://127.0.0.1:8330` 即可。

### 第五步：打开网页登录小米账号

1. 浏览器访问 `https://health.yourdomain.com/`，输入刚才设置的管理员密码。
2. 进入 **「设备与同步」→「登录 / 切换小米账号」**，直接输入小米手机号和密码登录（若触发安全验证，点页面内的验证链接确认后再点一次登录即可）。
3. 点击 **「立即拉取最新数据」**，几秒后切回 **「今日概览」** 就能看到完整的心率、睡眠、压力和生理周期看板啦！

---

## 🤖 接入 Aru（MCP 工具按需查询）

在 Aru 的 MCP 设置中新增一个 **Streamable HTTP** 服务：

| 配置项 | 填写内容 |
| --- | --- |
| **名称** | 小米健康 |
| **传输方式** | `streamable-http` |
| **Endpoint URL** | `https://health.yourdomain.com/mcp/`（注意末尾斜杠） |
| **鉴权 Header 名称** | `X-API-Key` |
| **鉴权 Header 值** | `mhk_你刚才生成的完整Token`（不要多填空格或标点） |

连接成功后，你的 AI 将拥有 **15 个健康工具**：
- `query_heart_rate`：精确到单次采样时间点的心率明细与峰值
- `query_sleep`：夜间/小睡分期时长与整晚 HRV
- `query_menstruation`：生理周期记录、当前阶段与下次经期倒计时
- `query_stress` / `query_spo2` / `query_workouts` / `get_daily_summary` / `sync_data` 等

---

## ⏱️ 进阶：接入 Aru「时间感 + 小米体征」无感插件

> 本插件的时间感 hook 结构与“新睡眠只推送一次”机制**借鉴自 沈屿 & 宁宁《时间感教程》**，在此特别致谢原作者！本版将其数据源改接为小米健康云接口，省去了配置 iPhone 快捷指令与独立端口的步骤。

1. 下载仓库里的 `aru-plugin/timesense-mihealth.aru.json`。
2. 用文本编辑器打开，把 `script` 开头三个变量改成你自己的：
   - `START='2026-01-01'` → 你们的纪念日（不想要可留空 `''`）
   - `NAME='她'` → AI 对你的称呼（如 `宝宝`）
   - `TOKEN='mhk_换成你的只读Token'` → 第三步签发的只读 Token
3. 把改好的 `.aru.json` 存进手机「文件」，在 Aru 的本地插件里导入安装。
4. 点进插件里的 **「小米健康数据」连接设置**：
   - **服务器地址（Base URL）**：`https://health.yourdomain.com`（注意以 `https://` 开头，末尾**不要**加 `/api/...`）
   - **授权方式**：选 **匿名**（密钥已随参数 `k` 发送），保存并启用。

启用后效果示例（仅作为后台背景小字条送给 AI，不打扰正常聊天）：

```text
⏱ 宝宝这条在 02:09:06，距上一条隔了 2分47秒；今天第 2 次开口。
⌚ 宝宝手环（01:54 同步）：❤️ 心率 63(01:20)　峰 108　🫧 压力 37　👣 今天 50 步　🔥 活动 18 千卡
😴 新同步上来的睡眠（只给这一次）：12-20 18:37 睡着 → 19:49 醒，实际睡了 1小时12分
```

---

## 🔒 安全与免责声明

- **单人自托管专用**：本项目仅用于同步与查看你自己的小米账号数据，**切勿把部署后的后台域名或 Token 公开给他人共用**。
- `passToken` 使用环境变量中的 Fernet 主密钥加密存放在本地 SQLite，API Key 仅存哈希值。
- 本项目为非官方开源工具，与小米官方无关；所有健康数据仅供参考，不构成医疗建议。

## 致谢与协议

- 联合整理、UI 设计与小米适配：**珺（Elowen） × 世如玉**
- 时间感插件结构与一次性睡眠已读机制借鉴致谢：**沈屿 & 宁宁《时间感教程》**
- 底层开源项目致谢：[MarceloJesse/mi-health-mcp](https://github.com/MarceloJesse/mi-health-mcp) / [lyizhuo/mi-health-mcp](https://github.com/lyizhuo/mi-health-mcp) / [kubulashvili/mi-fitness-mcp](https://github.com/kubulashvili/mi-fitness-mcp)
- 代码遵循 **MIT** 协议；本文档、教程与宣传图未经作者许可严禁二传、二改、洗稿搬运及商用。
