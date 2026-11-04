# 工具与正式记录映射

以当前 MCP 暴露的输入/输出 Schema 为准。本页只说明易混淆映射，不复制全套契约。所有 `*_save` 入参共用 `mutationId, id, projectId, expectedRevision, data`；`data` 包含 `title, tags, references` 及该类型字段，省略字段不能当作更新补丁。

| 任务                   | 实际操作与记录                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 查找作品/资料          | `library_search(kind, projectId, query, limit, after)` 返回分页目录；`record_read(id, revision?)` 取所需正文。IP 对应 project 与 series，不存在 NarrativeOS 的 project_open                       |
| 系列、季、集           | `series_save` 的 premise；`season_save` 的 seriesId / order / arc；`episode_save` 的 synopsis / seasonId / canvasIds。跨集状态 `character_state_save`，伏笔 `thread_save`，改编 `adaptation_save` |
| 剧本/图片提示/制作决定 | `document_save`：category=script / direction / decision 等，body, episodeId, sourceUrl；图片提示存 direction 文档，不伪造图片生成任务                                                             |
| 身份→造型→图片候选     | `subject_save`：role, description, voice?；`look_save`：subjectId, description, scope；`asset_save`：mediaId, lookId, source, parentAssetId, videoReference。三个对象分别有版本                   |
| 图片采用               | `asset_adoption_save`：lookId, assetId, locked；不是上传成功就采用                                                                                                                                |
| 实际素材用在哪         | `binding_save` 保存 assetId / targetId / purpose；画布资产节点的 libraryAsset 为准确资产 Ref，计划 libraryReferences 为准确资产 Ref 数组                                                          |
| 场次与镜头             | `scene_save`：episodeId, document, order, body, lookIds；`shot_save`：sceneId, order, action, dialogue, direction, camera, sound, plan, lookIds                                                   |
| 同画布分场             | `group_save`：canvasId, nodeIds, color；`episode_canvas_create` 只用于确需新建的本集画布，不按场次重复建                                                                                          |
| 生成草稿               | `node_create` 的 content.kind=plan；`node_update` 提交 kind=plan 的局部字段。`plan_fork` 保留来源，不生成                                                                                         |
| 视频/图片审看          | `media_read` 元数据；`media_inspect` 技术检查；`media_frame` 实际抽帧；`media_audio` 原声片段；查看像素/试听需客户端能力和真实文件                                                                |
| 问题/复查              | `issue_save` 保存 candidateId, mediaHash, at, until, category, observation, evidenceMediaIds, repairPlan；`finding_save` 对应准确 issue Ref、新 candidateId / hash 和 result                      |
| 编排/导出              | `sequence_save` 保存准确片段、字幕和音轨；`export_prepare` 冻结该版本，之后 `task_submit` 执行本机导出，不据此获得付费视频授权                                                                    |
| 恢复/影响              | `record_history` / `record_diff` / `record_impact`，`record_restore` 以当前 expectedRevision 形成恢复新版；画布操作有 `operation_undo` / `operation_redo`                                         |

多宫格故事板直接用asset_save：lookId=null、videoReference=storyboard、storyboard={panelCount,readingOrder}，保留真实mediaId、来源和版本，不创建虚假subject/look。画布asset节点role=storyboard；2.5方案引用准确资产版本。故事板的使用由方案引用决定，不调用需要lookId的asset_adoption_save。

生成方案引用可以从画布真实资产节点解析，也可直接指定 libraryReferences；不要让同一文件在两处重复输入。提示里的稳定标签 `@[人物甲](asset:实际资产UUID)` 指向资产身份，准备任务时才按实际去重后的顺序转换编号。媒体 UUID、资产 UUID、人物 UUID 和图片序号不是同一个编号。

SceneDock 没有旧项目的 `video_api_read`、`video_prompt_save`、`video_plan_read`、`image_prepare`、`asset_import`、`image_preview`；勿照抄其工具。实际视频配置用 `generation_catalog`、plan、`task_prepare`，图片文件通过[本机媒体助手](media.md)。
