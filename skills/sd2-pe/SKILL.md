---
name: sd2-pe
description: 火山官方 sd2-pe 的 SceneDock 适配入口，用于 Seedance 2.0 视频提示编写与返修；Fast/Mini参考其写法，效果按各自实际验证范围判断。
---

# Seedance 2.0 官方指导：SceneDock 接入

这是本项目的接入入口；[官方原文](references/official-guide.md)从火山官方技能源取得，正文逐字保留，校验与安装来源见[上游锁定记录](../upstream.lock.json)。入口及项目适配由 SceneDock 编写，不把它们冒称官方原版。

先读[项目适配与取舍](../_shared/seedance-official.md)，再读官方原文中当前任务相关部分：引用语法、任务分类、复杂度分流、元素映射、结构化重写及输出自检。简单连续事件用路径 A；多事件或多机位用路径 B 的三段组织。使用镜头序号，保持主体与真实参考一一对应。

按[2.0 实用写法](../_shared/seedance-2-0.md)落实到中文正文。官方默认低缓小动作、分拆人物多视图、固定素材套餐等建议不能覆盖用户已定剧情、节奏、人物整板和当前接口范围；明确记录 2.0 多视图风险。2.0 的默认质量/约束包不迁移到 2.5。

只编写提示时交付正文；需要保存、冻结或执行时按[SceneDock 视频流程](../scenedock-seedance-video/SKILL.md)和实际模型目录继续。本技能不因优化提示自动提交生成。
