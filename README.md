> **联合整理与改造署名：珺（Elowen） × 世如玉**  
> **上游致谢**：本项目后端基于 MIT 开源项目 [MarceloJesse/mi-health-mcp](https://github.com/MarceloJesse/mi-health-mcp) 增强改造。  
> **版权声明**：本项目新增的中文教程文档、宣传视觉、架构示意图与前端原创 Bento UI 设计由 **珺（Elowen）× 世如玉** 联合制作，**未经许可严禁对文档、教程及宣传图进行二传、二改、洗稿搬运或商用**（代码部分遵循 MIT 协议，须保留原作者及上游署名）。

# Mi Pulse · 小米运动健康 MCP 私人看板

> 把你的小米手环 / 手表云端数据（单次心率、睡眠分期与 HRV、压力、血氧、步数、生理周期）同步到自己的服务器，**无需在手机配置快捷指令**，自带 **100% 原创日夜双色 Bento 网页看板 + 15 个标准 MCP 工具**，轻松接入 **Aru / Claude / Cursor / Meta Muse** 等 AI 客户端。

## 📸 原创 Bento 面板预览（日夜双色）

![Mi Pulse 原创日夜双色 Bento 健康看板](https://shot.elowensry.top/a28564c83c6fc10f/mi-pulse-bento-preview.png)

## 🧩 生态联动示意图（小米云端 × 灵犀看门狗 × 时间感 Hook）

![Mi Pulse × 灵犀看门狗 × 时间感 Hook 联动架构图](https://shot.elowensry.top/a28564c83c6fc10f/mi-pulse-ecosystem-arch.png)

---

## ✨ 本版核心增强

1. **服务器直连小米云端（免快捷指令）**：数据由服务端每 30 分钟直接从小米运动健康云端同步提取，不需要在 iPhone 上折腾复杂快捷指令，即可读到单次心率明细与峰值（突破苹果健康摘要仅看日均值的限制）。
2. **小米账号密码直登 + 三重授权方式**：原版仅支持扫码，现已支持网页端**账号密码直接登录**（含安全验证跳转）、**手机一键跳转/扫码**、以及**手动填写 userId + passToken**；并修复海外服务器（如东京/新加坡 VPS）长轮询域名被拦截的问题。
3. **新增生理周期同步与预测**：直接读取小米运动健康云端 `menstruation` 经期记录，自动计算当前周期阶段、距离下次经期倒计时与预计排卵日，并提供全新 MCP 工具 `query_menstruation`。
4. **100% 原创双色 Bento 健康看板**：
   - 支持**日间燕麦白 / 暗夜深炭灰**一键切换（夜间自动护眼）。
   - **今日概览**：最新单次心率、近 24h/今日心率曲线（含均值虚线与峰谷统计）、睡眠结构横向时间轴 + HRV、生理周期圆环进度、四段压力分布、每日活动与 SpO2 血氧。
   - **七日回顾**：周一至周日日历切换，逐日查看心率明细与近 7 日睡眠柱状图。
5. **可适配灵犀老师「看门狗」数据联动**：如果你同台服务器已搭建灵犀老师的看门狗，只需把看门狗数据目录只读挂载进容器，就能将原本快捷指令推给看门狗的**手机电量、地理打卡、今日切屏次数与近期 App 轨迹**一并汇总到本服务的 `/api/vitals` 接口里，不用再重复折腾。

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

# 创建给 MCP 使用的读写/同步 Token（只会显示一次，请妥善保存！）
docker compose exec mi-health mi-health key create --label aru --scopes read,sync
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

## 🔗 进阶联动指路

### 1. 适配已搭建「灵犀老师看门狗」的用户（聚合手机快捷指令数据）
如果你已经在同一台服务器上搭建了**灵犀老师的看门狗**，平时手机快捷指令推给看门狗的**电池状态、地理打卡、每日切屏次数与近期 App 动态**（`app_usage.jsonl`）也能直接桥接到本服务中：
- 在 `docker-compose.yml` 的 `volumes` 下加一行只读挂载（路径按你服务器实际位置调整）：
  `- /你的看门狗目录:/watchdog:ro`
- 重启容器后，`/api/vitals/latest` 与 `/api/vitals/seen` 会自动附带 `phone_line`、`battery_text`、`app_switches` 等汇总字段，不必再让 AI 单独频繁调看门狗查岗。

### 2. 联动 Aru「时间感」Hook（无感小字条）
如果你想让 Aru 在每轮对话后台无感附带时间间隔、纪念日与精简体征小字条（无需每轮调用 MCP、更省 token），强烈推荐配合 **宁宁 & 沈屿** 开源的原版《时间感 · Aru》项目使用：  
👉 **原作者仓库指路**：https://github.com/sysy0628/aru-timesense

- **数据提取差异说明**：原作者方案默认使用 iPhone 快捷指令读取苹果健康推送给服务器；若搭配本仓库（Mi Pulse）使用，手环体征由服务端直接从小米云端同步（且可同步聚合灵犀看门狗的电量与切屏记录），可免去额外再建推送快捷指令的步骤。

---

## 🔒 安全与免责声明

- **单人自托管专用**：本项目仅用于同步与查看你自己的小米账号数据，**切勿把部署后的后台域名或 Token 公开给他人共用**。
- `passToken` 使用环境变量中的 Fernet 主密钥加密存放在本地 SQLite，API Key 仅存哈希值。
- 本项目为非官方开源工具，与小米官方无关；所有健康数据仅供参考，不构成医疗建议。

## 致谢与协议

- 联合整理、UI 设计与小米适配：**珺（Elowen） × 世如玉**
- 时间感 Hook 进阶联动指路：**宁宁 & 沈屿**（[sysy0628/aru-timesense](https://github.com/sysy0628/aru-timesense)）
- 看门狗数据联动适配：**灵犀老师看门狗**
- 底层开源项目致谢：[MarceloJesse/mi-health-mcp](https://github.com/MarceloJesse/mi-health-mcp) / [lyizhuo/mi-health-mcp](https://github.com/lyizhuo/mi-health-mcp) / [kubulashvili/mi-fitness-mcp](https://github.com/kubulashvili/mi-fitness-mcp)
- 代码遵循 **MIT** 协议；本文档、教程与宣传图未经作者许可严禁二传、二改、洗稿搬运及商用。
