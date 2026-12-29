# 随机分组 · 永久固定链接部署指南

目标：得到一个**固定不变的公网链接**，例如：

```
https://random-group-xxxx.onrender.com
```

使用 **Render 免费 Web 服务 + Upstash 免费 Redis + GitHub 免费仓库**，不需要信用卡。
（免费政策可能变化，以官网为准；当前 Render 免费服务 15 分钟无访问会休眠，Upstash 免费 Redis 用于保存分组数据，避免休眠/重启丢失。）

需要准备三个免费账号：**GitHub、Render、Upstash**。建议都用 GitHub 账号直接登录注册，省事。

---

## 第 1 步：把代码上传到 GitHub

1. 打开 https://github.com ，注册一个免费账号（如果还没有）。
2. 右上角 `+` → **New repository**：
   - Repository name 填 `random-group`
   - 选 **Public**
   - 点 **Create repository**
3. 在新仓库页面，点 **uploading an existing file**（上传已有文件）。
4. 在电脑上打开这个文件夹：

   ```
   C:\Users\ye\Documents\deepseek-harness\default-workspace\random-group-github
   ```

   把里面的 **`src` 文件夹、`public` 文件夹、`package.json`、`render.yaml`、`DEPLOY-GUIDE.md`** 一起拖进 GitHub 的上传区域。
5. 等文件列表出现，底部点 **Commit changes**。
6. 刷新仓库，确认根目录能看到 `src`、`public`、`package.json`、`render.yaml`。

> 如果拖拽文件夹不方便，也可以安装 GitHub Desktop，把 `random-group-github` 文件夹添加为仓库后推送。

---

## 第 2 步：创建免费 Upstash Redis（保存分组数据）

> 为什么需要它：Render 免费服务的文件系统是临时的，服务休眠/重启会清空文件；Upstash 免费 Redis 会把分组状态保存下来。

1. 打开 https://upstash.com ，用 GitHub 账号登录（或注册）。
2. 进入 **Redis** → **Create Database**：
   - Name：`random-group`
   - Region：选离你最近的，建议 `ap-southeast-1`（新加坡）
   - Type：Regional
   - Plan：Free
3. 创建后进入数据库详情，点 **Connect**（或查看连接信息），复制 **Redis URL**，形如：

   ```
   rediss://default:XXXXXXXXXXXXXXXX@xxxx.upstash.io:6379
   ```

   **注意以 `rediss://` 开头**，整串都要复制，不要外泄。
4. 免费套餐当前约 250MB、每月 50 万次命令，个人活动足够用。

---

## 第 3 步：在 Render 部署

1. 打开 https://render.com ，用 GitHub 账号登录（或注册）。
2. 点 **New +** → **Blueprint** → 连接 GitHub → 选择刚才的 `random-group` 仓库 → 确认。
3. Render 会读取仓库里的 `render.yaml`，出现一个免费的 Node Web Service。
4. 环境变量 `REDIS_URL`：
   - 如果页面直接要求填写，把第 2 步的 `rediss://...` 粘贴进去；
   - 如果没要求，等部署完成后进入服务 → **Environment** → **Add Environment Variable**：
     - Key：`REDIS_URL`
     - Value：第 2 步复制的完整 `rediss://...`
   - 保存后 Render 会自动重新部署。
5. 等待日志出现 **Live**。点击生成的网址，例如：

   ```
   https://random-group-xxxx.onrender.com
   ```

   第一次打开可能需要约 1 分钟（免费服务唤醒）。

> 不填 `REDIS_URL` 也能启动，但数据会存在临时文件里，Render 休眠或重启后会丢失分组，所以**必须填 Upstash 地址**。
> Render 免费服务的休眠不会影响 Redis 里的数据；再次访问会自动唤醒。

---

## 第 4 步：使用

- 打开 `https://random-group-xxxx.onrender.com`，发起分组，二维码和“分享链接”会自动使用这个永久固定域名。
- 把链接发到微信群，或让大家扫码。
- 每个分组仍然按规则 **24 小时后自动清空**，这是分组本身的规则。
- 这个网址从此固定，不再依赖你这台电脑开机，也不怕重启换链接。

---

## 常见问题

**Render 显示部署失败？**
进入服务 → **Logs** 看最后几行报错。常见原因：
- `REDIS_URL` 没填或格式不对：要完整的 `rediss://default:...:6379`；
- 仓库根目录缺少 `package.json` / `render.yaml`；
- 免费实例启动较慢，多等一会儿。

**页面打开很慢 / 第一次转圈很久？**
Render 免费服务 15 分钟无人访问会休眠，再次访问需要约 1 分钟唤醒。分组数据在 Redis 中，不会丢。

**Upstash 免费额度会用完吗？**
小规模活动远低于 50 万次命令/月。每个新成员加入会写一次 Redis，创建分组也会写一次。

**以后改了代码怎么办？**
把修改后的文件重新上传/提交到 GitHub，Render 会自动重新部署；Redis 里的数据还在。

**旧的本机/临时链接还能用吗？**
旧 `trycloudflare.com` 临时链接已经失效且不能恢复；旧的分组数据也已按 24 小时规则过期。部署完成后使用新的固定链接。
