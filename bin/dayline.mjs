#!/usr/bin/env node
// 给 npm link 用的入口：把命令行挂成全局 `dayline` 命令，
// 这样在任何项目目录里都能直接调用，而日历数据始终是同一份。
await import(new URL("../src/cli.ts", import.meta.url).href);
