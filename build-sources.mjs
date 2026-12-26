name: update-sources

on:
  schedule:
    - cron: '0 * * * *'          # 每小时整点跑一次；想每天一次改成 '0 3 * * *'
  workflow_dispatch:             # 允许手动触发
  push:
    branches: [ main ]
    paths-ignore:                # 关键：bot 改 sources.json/report.txt 时不再触发，避免无限循环
      - 'sources.json'
      - 'report.txt'

permissions:
  contents: write                # 关键：允许推送回仓库

concurrency:                     # 关键：同一时刻只跑一个，防止并发提交互相冲突
  group: update-sources
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0         # 拉全历史，便于 rebase
          persist-credentials: true

      - uses: actions/setup-node@v4
        with:
          node-version: '20'     # ≥18 才有内置 fetch / AbortSignal.timeout

      - name: Build source list
        run: node build-sources.mjs

      - name: Commit if changed
        run: |
          git config user.name  "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

          git add sources.json report.txt

          if git diff --cached --quiet; then
            echo "无变化，跳过提交"
            exit 0
          fi

          git commit -m "chore: 更新 sources.json ($(date +%F))"

          # 核心修复：push 前先同步远端最新提交（含 bot 自己的历史提交），再变基，避免 non-fast-forward
          git pull --rebase origin main

          git push origin HEAD:main
