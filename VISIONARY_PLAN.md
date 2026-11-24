# Visionary：PixiJS 富文本 + 多维表格 + 演示文稿 + Loro 协同

## Context

当前仓库只有 `README.md`（目标为“纯 pixijs 绘制”）和通用 `.gitignore`，没有可复用实现。需求是从零构建 Vue 3 + 最新稳定 PixiJS 的三种并列文档类型：Word-like 流式富文本、Excel-like 且带 grid/gallery/form/gantt/kanban/search/calendar 七种视图的多维表格、PowerPoint-like 且自由度更高的纯 Canvas 演示文稿。三者都采用 Notion-like block 命令与选择模型，Loro 是唯一协同数据源，后端采用 ASP.NET Core 10 + `sensslen/loro-cs`。

最终形态是单进程、本地优先的可运行产品：Vue 负责应用壳、工具栏、菜单和对话框；PixiJS 负责三类文档的全部可见内容；浏览器原生隐藏 textarea 只承担键盘、IME、剪贴板输入，不承担可见富文本渲染。block 是统一交互抽象而非强行统一数据形状：文档使用流式 block tree，表格使用 field/row/view，演示文稿使用 slide + 绝对定位 block。presence 使用独立的 Loro Ephemeral Store。

## Approach

### 1. 锁定技术基线并建立工作区

- 使用 pnpm workspace，目录为 `apps/web`、`apps/server`、`packages/core`、`packages/protocol`、`packages/pixi-editor`；`packages/core` 放框架无关的 Loro schema、命令、查询和视图投影，`packages/pixi-editor` 放布局与渲染，避免 Vue/Pixi 对象进入协同模型。
- 已核对当前稳定包并固定：Vue `3.5.46`、PixiJS `8.23.0`、`loro-crdt` `1.19.0`、`loro-websocket` `0.6.2`、`loro-adaptors` `0.6.1`、`loro-protocol` `0.3.0`、NuGet `LoroCs` `1.18.0`；后端目标框架 `net10.0`。Vue 3.6/Vapor 尚非最新稳定发布，不采用 RC。
- Web 使用 Vite + TypeScript + Vue Router + Pinia，样式用 SFC `<style scoped>` + CSS custom properties，不引入 Tailwind 或组件库。所有 SFC 使用 `<script setup lang="ts">`、类型化 `defineProps`/named-tuple `defineEmits`、Vue 3.5 响应式 props 解构、`defineModel<T>()`、`defineOptions`、`defineSlots`、`useTemplateRef`、`useId`；不为 Vapor 写分支。LoroDoc、Pixi Application、Container 和大型行缓存用 `shallowRef`/`markRaw`，禁止深层 `reactive` 包装 WASM/场景对象。
- 本地运行时已有 Node `26.13.1`、pnpm `12.23.0`、.NET SDK `10.0.401`，无 Docker；因此持久化选 EF Core 10 + SQLite 文件 `apps/server/App_Data/visionary.db`，不引入需要额外服务的 PostgreSQL/Redis。
- 依赖理由与官方依据：Pixi v8 必须 `new Application()` 后 `await app.init()`，使用 `app.canvas`；`Text` 更新会重栅格化，`HTMLText` 异步且不适合自研 caret，`BitmapText` 不适合大型 CJK 字符集，因此富文本采用自有 Delta 布局 + 缓存的 `Text`。Loro JS 文本索引用 UTF-16；LoroMap 是 LWW，动态共享子容器使用 `ensureMergeable*`；Loro 官方协议是语言无关二进制协议，C# 端自行实现 Recv，浏览器复用官方 client/adaptor。
- 一手资料：[Vue `<script setup>` 与宏](https://vuejs.org/api/sfc-script-setup.html)、[PixiJS 文本系统](https://pixijs.com/8.x/guides/components/scene-objects/text)、[Loro JS API](https://loro.dev/docs/api/js)、[Loro 容器覆盖规则](https://loro.dev/docs/concepts/container)、[Loro 持久化](https://loro.dev/docs/tutorial/persistence)、[Loro Sync Protocol v1](https://github.com/loro-dev/protocol/blob/main/protocol.md)、[loro-cs](https://github.com/sensslen/loro-cs)、[ASP.NET Core 10 WebSockets](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/websockets?view=aspnetcore-10.0)。`loro-cs` README 明确说明绑定仍很薄，因此协议和房间生命周期必须由本项目实现。
- 增量算法一手资料：[VS Code `PieceTreeBase`](https://github.com/microsoft/vscode/blob/main/src/vs/editor/common/model/pieceTreeTextBuffer/pieceTreeBase.ts)（original/change buffer、piece lineFeedCnt、tree metadata/cache validate）、[Loro Operations and Changes](https://loro.dev/docs/concepts/operations_changes)（原子 op、`(peerId,counter)`、commit change）与 [Loro Event Graph Walker](https://loro.dev/docs/concepts/event_graph_walker)（局部索引与只重放分叉历史）。所以 append-only 留在 Loro update log，JSONL 只做逻辑快照。



### 2. 严格定义逻辑 Block、JSONL 快照与 Loro 物理映射

在 `packages/core/src/schema.ts` 建立**逻辑快照类型**，它只包含可持久化的用户意图，不包含 Pixi Container、测量矩形、数组下标、parentId、hover、selection、drag preview 或 cache revision。公共信封只有稳定身份、类型、版本和类型参数；布局与内容按 union 特化，不强迫所有 block 都有 text/children/x/y：

```ts
type BlockId = string; // new user-created IDs use crypto.randomUUID(); seed IDs may be human-readable
type DocumentKind = "document" | "database" | "presentation";
interface BlockBase<K extends string, P> { id: BlockId; type: K; v: 1; props: P }
type DeltaOp = { insert: string; attributes?: TextMarks };
type TextMarks = { bold?: true; italic?: true; underline?: true; strike?: true; code?: true; link?: string; color?: string };
type TextFlowType = "paragraph" | "heading1" | "heading2" | "heading3" | "bulleted" | "numbered" | "quote" | "code";
interface TextProps { align: "left" | "center" | "right" }
interface TextFlowBlock extends BlockBase<TextFlowType, TextProps> { text: DeltaOp[]; children: FlowBlock[] }
interface TodoBlock extends BlockBase<"todo", TextProps & { checked: boolean }> { text: DeltaOp[]; children: FlowBlock[] }
interface DividerBlock extends BlockBase<"divider", Record<string, never>> { children: [] }
interface ContainerBlock extends BlockBase<"container", { role: "section" | "footer" }> { children: FlowBlock[] }
interface DatabaseBlock extends BlockBase<"database", DatabaseData> { children: FlowBlock[] }
type FlowBlock = TextFlowBlock | TodoBlock | DividerBlock | ContainerBlock | DatabaseBlock;
```

`children` 是一维递归数组；即使形成视觉多行/多列，也不使用 `Block[][]`，因为二维下标在插入、移动和并发合并中不是稳定身份。文档根是 `FlowBlock[]`：N 个 paragraph、一个 database、一个 footer container 就是 N+2 个最外层元素；每个元素的整棵子树属于该元素。父级由嵌套位置唯一推导，不能同时存 parentId 造成双事实源。

数据库结构直接作为 database block 的 props，独立 database 文档只有一个最外层 database block；Word 中嵌入时也是同一个结构，不再用 databaseId 引用第二份数据：

```ts
interface Attachment { id: string; name: string; url: string; mimeType: string; size: number }
interface SelectOption { id: string; label: string; color: string }
interface FieldBase<T extends string, C> { id: string; name: string; type: T; config: C }
type TextField       = FieldBase<"text", Record<string, never>>;
type NumberField     = FieldBase<"number", { precision: 0|1|2|3|4|5|6 }>;
type CheckboxField   = FieldBase<"checkbox", Record<string, never>>;
type SingleField     = FieldBase<"singleSelect", { options: SelectOption[] }>;
type MultiField      = FieldBase<"multiSelect", { options: SelectOption[] }>;
type DateField       = FieldBase<"date", Record<string, never>>;
type UrlField        = FieldBase<"url", Record<string, never>>;
type AttachmentField = FieldBase<"attachment", Record<string, never>>;
type Field = TextField | NumberField | CheckboxField | SingleField | MultiField | DateField | UrlField | AttachmentField;
type CellValue = string | number | boolean | string[] | Attachment[] | null;
interface Row { id: string; createdAt: number; cells: Record<string, CellValue> }

interface ViewBaseConfig {
  visibleFieldIds: string[];
  filters: FilterGroup;
  sorts: { fieldId: string; direction: "asc" | "desc" }[];
  searchText: string;
}
interface ViewBase<T extends string, C> { id: string; name: string; type: T; config: C }
type GridView     = ViewBase<"grid",    ViewBaseConfig & { fieldWidths: Record<string, number> }>;
type GalleryView  = ViewBase<"gallery", ViewBaseConfig & { coverFieldId: string | null }>;
type FormView     = ViewBase<"form",    ViewBaseConfig & { formFieldIds: string[]; requiredFieldIds: string[] }>;
type GanttView    = ViewBase<"gantt",   ViewBaseConfig & { startFieldId: string | null; endFieldId: string | null; progressFieldId: string | null }>;
type KanbanView   = ViewBase<"kanban",  ViewBaseConfig & { groupByFieldId: string | null }>;
type SearchView   = ViewBase<"search",  ViewBaseConfig>;
type CalendarView = ViewBase<"calendar",ViewBaseConfig & { dateFieldId: string | null }>;
type View = GridView | GalleryView | FormView | GanttView | KanbanView | SearchView | CalendarView;
interface DatabaseData { id: string; name: string; fields: Field[]; rows: Row[]; views: View[] }
interface FilterRule { fieldId: string; operator: FilterOperator; value: unknown }
interface FilterGroup { op: "and" | "or"; rules: (FilterGroup | FilterRule)[] }
type FilterOperator = "isEmpty" | "isNotEmpty" | "eq" | "neq" | "contains" | "notContains" | "gt" | "gte" | "lt" | "lte" | "before" | "after";
interface Manifest { documentId: string; kind: DocumentKind; title: string; schemaVersion: 1 }
interface DocumentSnapshot { manifest: Manifest; blocks: RootBlock[] }
```

字段与 view 校验进一步固定：BlockId 在整个文档/演示文稿内全局唯一；DatabaseData.id 在所属 document 内唯一；field/row/view id 在**所属数据库内**唯一，跨 database 可重复；select option id 在所属字段内唯一。field name 非空，select option label 非空、color 必须是 `#RRGGBB`，number precision 只接受 `0..6`。view 的 `visibleFieldIds/formFieldIds/requiredFieldIds` 必须按引用的 field id 去重且都存在（已删除字段的引用除外），`requiredFieldIds` 必须是 `formFieldIds` 子集；filter/sort 的 fieldId 必须是同 database 的现存字段，失效引用只显示“修复视图”并由查询跳过。grid `fieldWidths` 中宽度必须为有限数且在 `40..2000`；view 专属 field id 必须是同 database 现存且类型匹配（cover=attachment、gantt start/end=date、progress=number、groupBy=singleSelect、dateField=date）或为 null。attachment cell 中每个文件 url 必须为 http(s)，id 在同一 cell 内唯一，mimeType 非空，size 为有限非负数。

`ViewConfig` 的公共必填字段是 `visibleFieldIds: string[]`、`filters: FilterGroup`、`sorts: {fieldId;direction}[]`、`searchText: string`；各类型的专属字段只允许 `GridView.fieldWidths`、`GalleryView.coverFieldId`、`FormView.formFieldIds/requiredFieldIds`、`GanttView.startFieldId/endFieldId/progressFieldId`、`KanbanView.groupByFieldId`、`CalendarView.dateFieldId`，SearchView 无专属字段。`requiredFieldIds` 必须是 `formFieldIds` 子集；view `type` 创建后不可变，不能通过 `updateView` 改变，必须新建视图。

筛选为 `FilterGroup = { op:"and"|"or"; rules:(FilterGroup|FilterRule)[] }`，rule 为 `{ fieldId; operator; value }`，operator 只允许 `isEmpty/isNotEmpty/eq/neq/contains/notContains/gt/gte/lt/lte/before/after`；空 group 恒为 true，嵌套 group 先求值。filter value 类型固定：`contains/notContains` 只接受 string；`eq/neq` 接受该字段类型的标量（multiSelect 为去重 option id 数组，checkbox 为 boolean）；`gt/gte/lt/lte` 只接受 finite number 且字段必须 number；`before/after` 只接受 `YYYY-MM-DD` 且字段必须 date；`isEmpty/isNotEmpty` 不携带 value。适用性固定：text/url 用 isEmpty/isNotEmpty/eq/neq/contains/notContains，number 用 isEmpty/isNotEmpty/eq/neq/gt/gte/lt/lte，checkbox 用 eq，select 用 isEmpty/isNotEmpty/eq/neq（multiSelect 的 eq 表示包含全部选中 option），date 用 isEmpty/isNotEmpty/eq/neq/before/after，attachment 用 isEmpty/isNotEmpty；JSONL 中出现不适用组合或 value 类型不匹配整份拒绝。cell 类型按 field.type 验证：text/url 为 string 或 null，number 为有限 number 或 null，checkbox 为 boolean 或 null，singleSelect 为 option id 或 null，multiSelect 为去重 option id 数组或 null，date 为 `YYYY-MM-DD` 或 null，attachment 为 Attachment[] 或 null。日期-only 为 `YYYY-MM-DD`；text/url 的 JSONL 值是纯文本，物理 CRDT 中才展开为 LoroText。

演示文稿根是 `SlideBlock[]`，slide 本身是最外层 block；自由元素的 transform 是相对直接父级的用户意图，组嵌套递归出现，flow height 则永不持久化：

```ts
interface Transform { x: number; y: number; width: number; height: number; rotation: number; flipX: boolean; flipY: boolean }
interface CanvasStyle { fill?: string; stroke?: string; strokeWidth?: number; opacity: number }
interface CanvasBase<K extends string, P> extends BlockBase<K,P> { transform: Transform; style: CanvasStyle }
interface CanvasTextBlock extends CanvasBase<"text", { verticalAlign: "top"|"middle"|"bottom"; horizontalAlign: "left"|"center"|"right"; fontSize: number; fontFamily: "sans"|"serif"|"mono" }> { text: DeltaOp[]; children: [] }
interface CanvasShapeBlock extends CanvasBase<"shape", { shapeKind: "rect"|"ellipse"|"triangle"|"line"|"arrow" }> { children: [] }
interface CanvasImageBlock extends CanvasBase<"image", { src: string; fit: "contain"|"cover" }> { children: [] }
interface CanvasGroupBlock extends CanvasBase<"group", { naturalWidth: number; naturalHeight: number }> { children: CanvasBlock[] }
type CanvasBlock = CanvasTextBlock | CanvasShapeBlock | CanvasImageBlock | CanvasGroupBlock;
interface SlideBlock extends BlockBase<"slide", { background: string }> { children: CanvasBlock[] }
type RootBlock = FlowBlock | SlideBlock;
```

统一 block 的共性严格限定为：**稳定 id、可辨识 union、递归 children、统一命令生命周期**。FlowBlock 的宽高由内容计算，DatabaseBlock 的宽高由当前 view 投影计算，CanvasBlock 的 transform 才持久化；不能把三者都塞进一种“万能 block”。所有 canvas rotation 以自身中心为 pivot；group 创建时以子块世界包围盒记录大于 0 的 `naturalWidth/naturalHeight`，local matrix 为 `T(x,y) × T(width/2,height/2) × R(rotation) × S(flipX?-1:1,flipY?-1:1) × S(width/naturalWidth,height/naturalHeight) × T(-naturalWidth/2,-naturalHeight/2)`；leaf 的 natural 尺寸就是当前 width/height，不额外保存。world matrix 为 parentWorld × local。

为避免不可表示的 shear，group 有额外硬约束：`flipX=flipY=false`，resize 只能通过角点**等比**改变 `width/height`（保持 `width/naturalWidth === height/naturalHeight`，边中点 handle 隐藏），缩放系数 `s=width/naturalWidth` 限制在 `0.01..100`。这样 group 世界矩阵只包含平移、旋转、等比缩放，子块仍能保持各自 local transform。解组时按 `s = group.width / group.naturalWidth` 计算，先断言 `|group.height/group.naturalHeight - s| <= 1e-6`，否则抛 `BlockCommandError("group_not_uniform")`；对每个 child，取其 local 中心经 group world matrix 变换后的 world 中心，令 `child.rotation=(group.rotation+child.rotation) mod 360`、`child.width*=s`、`child.height*=s`、`child.x=centerX-child.width/2`、`child.y=centerY-child.height/2`，文本的 `fontSize*=s`，shape 的 `strokeWidth*=s`，child 的 `style.opacity*=group.style.opacity`，嵌套 group 的 `naturalWidth/naturalHeight` 保持不变而 width/height 乘 s；z-order 保持原 children 顺序。group 的 `fill/stroke/strokeWidth` 不参与绘制，只保留 `opacity`。若用户试图对 group 使用边中点/非等比缩放，命令层拒绝并提示“Group 仅支持等比缩放”。

v1 validator 对输入 `unknown` 递归检查所有 required key、union discriminant、ID 格式（1–128 个 `[A-Za-z0-9._:-]`，首字符为字母或数字；新建用户 ID 必须是 UUID）、有限 number、width/height≥0、rotation∈[0,360)、opacity∈[0,1]、strokeWidth≥0、group natural size>0、group flipX/flipY=false、group width/naturalWidth 与 height/naturalHeight 在 1e-6 内相等、canvas fontSize∈8..256、slide background 与 style fill/stroke/link/color 均为 `#RRGGBB`、http(s)/同源 image URL、Delta 仅 insert/已知 marks、日期格式和 field/cell 类型。未知 key/type/v 直接报错；空 text/children/rows 合法；rows 中指向已删除 field 的 orphan cell 是唯一允许保留的悬空引用，view 中失效 field id 则隐藏并在对应视图显示配置错误。

在 `packages/core/src/jsonl.ts` 实现 `encodeBlockJsonl(blocks: RootBlock[]): string`、`decodeBlockJsonl(text: string): RootBlock[]`、`decodeDocument(manifest: Manifest, text: string): DocumentSnapshot` 与 `encodeDocument(doc: LoroDoc, kind: DocumentKind, documentId: string): string`。`encodeDocument` 是唯一从已合并 Loro 状态生成逻辑 JSONL 的入口：读取 Loro 根 `title`/`meta` 并按最外层 block 组装 `DocumentSnapshot`，`documentId` 由调用方传入（服务端文档 id），可全量遍历，只用于导出/测试/调试，禁止在任何编辑事件或渲染循环中调用。JSONL **没有 header 行，每个最外层 block 恰好一行**；嵌套 children/fields/rows/views 都是该 JSON 值内的数组，文本换行编码为 `\n`（JSON 转义，反斜杠 + n）而不是物理换行。manifest 单独包含 `{ documentId, kind, title, schemaVersion:1 }`，由 `encodeManifest/decodeManifest` 处理。`decodeBlockJsonl` 是低层语法函数，空文本返回 `[]`；`decodeDocument` 再做业务边界：document 至少一个 root FlowBlock，database 恰好一个 children 为空的 DatabaseBlock 且 `props.id==="main"`，presentation 至少一个 SlideBlock；少于最小值或 kind 不匹配整份拒绝，不能用空文件绕过。序列化器递归按 key 字典序排序对象键、保持数组顺序，保证 canonical JSONL round-trip 字节一致；最后一个换行固定存在，空白行和非法 JSON/重复 id/非法 union 都整份拒绝，不做静默修复。

示例（每个代码行在文件中是一行；为可读性未按 key 排序，实际 canonical 输出会按键字典序；省略号不是合法输入；`db1` 仅为结构示意，不是合法完整 database 值，真实 database 至少一个 view）：

```jsonl
{"children":[],"id":"p1","props":{"align":"left"},"text":[{"insert":"Hello"}],"type":"paragraph","v":1}
{"children":[{"children":[],"id":"q1","props":{"align":"left"},"text":[{"insert":"嵌套引用"}],"type":"quote","v":1}],"id":"p2","props":{"align":"left"},"text":[{"insert":"父段落"}],"type":"paragraph","v":1}
{"children":[],"id":"db1","props":{"id":"main","name":"任务","fields":[],"rows":[],"views":[]},"type":"database","v":1}
{"children":[],"id":"f1","props":{"role":"footer"},"type":"container","v":1}
{"children":[{"children":[],"id":"t1","props":{"fontFamily":"sans","fontSize":24,"horizontalAlign":"left","verticalAlign":"top"},"style":{"fill":"#111827","opacity":1},"text":[{"insert":"标题\n第二行"}],"transform":{"flipX":false,"flipY":false,"height":160,"rotation":0,"width":480,"x":120,"y":120},"type":"text","v":1}],"id":"s1","props":{"background":"#FFFFFF"},"type":"slide","v":1}
```

存储职责必须分成两层，不能混用：**协同/恢复事实源是 Loro binary update log + 周期 snapshot**，它自带 `(peerId,counter)` 身份、因果 DAG、并发合并、撤销和 pending 依赖；**JSONL 是逻辑快照/交换/调试格式**，用于按最外层 block 流式读取、canonical diff、导入导出和测试。禁止每个输入事件改写包含该 block 的 JSONL 行：一次字符编辑会重写整个最外层子树（数据库可能是一整张大表），既产生 O(block size) 写放大，又无法表达并发删除、稳定顺序和版本向量。JSONL 只能从已合并 snapshot 以 O(N) 全量导出，或作为低频派生缓存原子替换；运行时索引、网络同步、崩溃恢复都不能依赖它。


物理 Loro 映射在 `initializeDocument(doc, kind, seed?)` 中完成。所有类型共用根 `meta`（`schemaVersion/kind/createdAt`）与 `title: LoroText`；`updatedAt` 只由服务端 DB 维护，不写入 Loro，避免每次编辑产生无意义 LWW 写。默认 seed 精确为：document 标题 `Untitled` + 一个空 paragraph（block id 固定 `block-default`）；database 标题 `Untitled database` + 一个 block id `block-default` 的 DatabaseBlock，其 props.id 固定 `main`，含 field id `name`(text) 和 `status`(singleSelect，option id 为 `todo/in-progress/done`、label 为 `Todo/In Progress/Done`、颜色 `#9CA3AF/#F59E0B/#10B981`)、0 行、view id `grid`（grid view）；presentation 标题 `Untitled presentation` + 一个 1280×720 空白 slide（block id `slide-1`）。这些业务 id 必须与 Loro 自身产生的 container id 区分，禁止重用 Loro id。创建者客户端必须在 POST 创建文档前完成 initialize 并导出 snapshot；服务端不会自行 seed，也不会在空 checkpoint 上接受别的客户端初始化。

业务 Block ID 与 Loro 容器身份必须分层保存：用户新建的 `BlockId` 由 `crypto.randomUUID()` 生成，seed 可用固定人类可读 id，但其作用域内必须唯一；BlockId 是 JSONL、selection、undo origin、EphemeralStore 的公共标识。LoroTree/MovableList 创建的节点/子容器拥有自己的 `TreeID`/`ContainerID`，只用于 CRDT 结构和移动，绝不当作业务 block id。新建 block 时先分配唯一 `BlockId`，把 `id/v/type/props` 写入节点 data，再创建文本/子列表容器。视图、字段、行、option 同理使用业务 `id`，Loro 容器由 `ensureMergeableMap(id)/insertContainer` 产生。删除/复制时只消费业务 id；不得因 Loro TreeID 变化而变更 BlockId，也不得为求稳定把 TreeID 写进 JSONL。

物理映射固定如下，JSON 的对象嵌套不等于 CRDT 容器嵌套：

- document：`blocks: LoroTree` 对应 FlowBlock 树，创建后立即调用 `blocks.enableFractionalIndex(0.001)`；每个 tree node data 存 `id/v/type`，`props` 用 `ensureMergeableMap("props")` 存各标量（`align/checked/role`），文本用 `ensureMergeableText("text")`。database node data 用 `ensureMergeableMap("database")` 存其 fields/rows/views，不再设置 databaseId 引用。
- database：根 `databases` 中只初始化 `main`，其 map 与内嵌 database props 同构。
- presentation：根 `presentation` 存 `width:1280/height:720/slides:LoroMovableList`。slide map 存 `id/background/blocks`，`blocks:LoroMovableList` 是一级 z-order；group map 同样存自己的 `children:LoroMovableList`。canvas block 的 `transform` 和 `style` 分别作为一个完整 LWW value 写入，避免一次 resize 的 x/y/width/height 被并发拆散；type/id 与 text 按上表映射。
- 每个 database map 都含 `fields/rows/views: LoroMovableList`。field map 存 `id/name/type`，number precision 与 select options 各作为一个 LWW key；view map 把 config 的每个 key 平铺保存（`visibleFieldIds/filters/sorts/searchText/...`），因此两人分别改宽度与筛选可合并，同一 key 仍为 LWW；`fieldWidths` 进一步按 `width.<fieldId>` 拆成独立 LWW key，避免两个用户改不同列宽时整对象互相覆盖；row 的 `cells:LoroMap` 中 text/url 用 `ensureMergeableText(fieldId)`，其他值用 scalar/array/null LWW；非文本空单元格读取 null 并 delete key，text/url 单元格在首次编辑时懒创建 LoroText，清空通过 `delete(0,length)` 保留空容器、读取时 length=0 归一为 null，禁止 delete 容器（否则会隐藏并发插入）；field 删除保留 orphan cell 供 undo 恢复。
- 删除 field 的单一 command 必须在同一 commit 内：从 fields 移除，删除每个 view 的 `visibleFieldIds/formFieldIds/requiredFieldIds` 引用、引用该 field 的 filter rule、sorts entry，并清空 cover/kanban/calendar/gantt 中指向它的配置；cells 中的值保留为 orphan 供 undo 恢复。UndoManager 因同一 commit 会同时恢复字段与视图配置。遇到远端/旧快照已有的失效 config 引用，renderer 隐藏该引用并显示“修复视图”，查询时跳过该 rule/field。

在 `packages/core/src/commands.ts` 实现唯一写入口：通用 create/delete/duplicate/move/undo，flow 插入/缩进/拆合，Delta replace/mark，数据库字段/行/单元格/视图命令，slide 排序和 canvas 新增/移动/缩放/旋转/翻向/z-order/group/ungroup。复合操作同一 commit 并带 origin，renderer 不得直接改 Loro。group 把选中元素移到新 group 的 children 并把 world transform 转为 group-local；ungroup 做逆变换，world 矩阵误差只允许 1e-6。

**正确性不变量与证明检查：** I1 BlockId 全文档唯一，DatabaseData.id 同文档唯一，field/row/view id 在同一 database 内唯一，option id 在同一 field 内唯一，非法重复拒绝导入；I2 嵌套结构天然单父且无环，LoroTree/MovableList 事件后重新验证；I3 顺序只由数组/Loro 顺序决定，下标永不持久化；I4 逻辑快照只含用户意图，runtime 可整体丢弃重建；I5 对任意合法 snapshot，`decode(encode(s))` 深度相等且 canonical bytes 相等；I6 两个 peer 收到相同 Loro update 集合后，导出的 canonical JSONL 相同；I7 canvas world transform 由父矩阵连乘，hit test 走其逆矩阵，因此移动 group 不修改子元素本地 transform 仍保持相同相对布局。上述每条都对应 Verification 的 property test，而不是口头约定。

### 2.1 Block 持久化属性、交互瞬态与事件状态机

持久化字段严格分为四组；派生字段绝不写入 Loro，否则 resize/scroll/selection 会制造无意义冲突：

| 范围 | 持久化属性 | 明确不持久化 | 推导/用途 |
|---|---|---|---|
| 所有 block | `id/v/type/props`；文本 block 的 `text`；容器 block 的 `children` | parentId、数组下标、depth、屏幕矩形、selected/hovered/editing、layout revision | parent/depth/order 由树/列表推导；选择默认本地，远端只放 Ephemeral |
| Flow | 上述 + `props.align/checked`；database 的完整 `DatabaseData` | y、height、line breaks、可见子集、滚动 | FlowLayoutIndex 前缀和与 Delta 布局推导 |
| Database | fields/rows/views 的规范化数组、cell 值、view config | projection 行序、filter match、搜索摘要、列 x、视口行列 | 每次读取 `projectRows` 重建，不复制数据 |
| Canvas | `transform/style`、text/shape/image/group props、group 的 natural 尺寸 | world matrix、AABB、选中框、snap guides、缩略图纹理 | CanvasSceneIndex 推导 world/AABB |
| Slide | background + ordered Canvas children | 当前 slide、缩略图、放映 index | slide 顺序由 MovableList；当前页是本地 UI |
| 文档/协作 | 根 title/meta、view 配置、slide 结构 | 连接状态、peer caret、剪贴板、undo 栈快照 | presence 独立 EphemeralStore，undo 用 Loro UndoManager |

交互选择也使用可判别联合，禁止各 renderer 自造：

```ts
interface FlowPoint { blockId: string; offset: number }
interface GridPoint { rowId: string; fieldId: string }
type Selection =
  | { kind: "title"; anchor: number; focus: number }
  | { kind: "flow"; anchor: FlowPoint; focus: FlowPoint }
  | { kind: "grid"; databaseId: string; viewId: string; anchor: GridPoint; focus: GridPoint }
  | { kind: "canvas"; slideId: string; ids: string[]; groupPath: string[]; text?: { blockId: string; anchor: number; focus: number } };
type EditorMode = "idle" | "title-text" | "flow-select" | "flow-text" | "grid" | "canvas-select" | "canvas-text" | "slideshow";
```

根 `title` 是除三类内容外唯一的文档文本：`title` selection 使用 UTF-16 `anchor/focus`，编辑时 `EditorMode="title-text"`；Enter 结束标题编辑而不创建 block，Backspace 只影响 title，不访问 flow tree。canvas 的 `text` 选择用于当前编辑中的 block，其余 canvas 选择只携带稳定 `ids`；两者共用同一 `TextInputController`。标题单击选中、双击或 Enter 进入编辑；Escape 放弃本次未提交的 composition 并退出，Enter 提交并进入 flow-select，点击其他区域先提交再离开；标题为空时 blur/Enter 恢复为 `Untitled` 但保留 undo 可撤销。标题不参与 flow 的 Enter 拆分、Tab 缩进或删除补偿。

状态转移固定如下：只有 `TextInputController` 一个活性实例；进入 `title-text/flow-text/canvas-text` 时先 `focus()` 透明 textarea 并保存原 selection，任何选择其他 block、pointer 到画布空白、切路由或打开模态框都先执行一次 `commitCompositionAndInput()` 再离开，禁止 blur 和 compositionend 各提交一次。进入 `flow-select/grid/canvas-select` 时 textarea `blur()` 并置 `readOnly`；进入 slideshow 时清空编辑 selection 但保留 Loro 订阅。`beforeinput` 只在 `title-text/flow-text/canvas-text` 模式处理；keyboard shortcut 先检查 `event.isComposing`、当前 mode 和焦点，不允许在 IME 组合中触发 toolbar/undo。

Flow 交互：文档空时自动保留一个 paragraph；单击 block 进入 block-select，再次单击或 Enter 进入 text；caret 命中由 `RichTextLayout.hitTest` 决定，点击行尾映射到该行最大合法 UTF-16 offset。拖拽前 8 CSS px 为点击阈值；drop 的三段热区为 before/after/inside（各占目标垂直高度 1/3），inside 仅在目标不是 divider 且深度≤8 时允许。Tab 把 block 变成前一 sibling 的最后一个 child，Shift+Tab 提升为父节点后一个 sibling；divider 不接收 children。Enter 只拆文本类 block；code block Enter 插入 `\n`，`Mod-Enter` 结束 code 编辑；空 bulleted/numbered/todo 按 Enter 转 paragraph。ordered list 序号按“连续、同 depth、同 type 的 numbered sibling”重算，遇到其他类型重置。database block 内部事件不冒泡成 flow block 拖拽。

Grid 交互：单击选 cell，Shift+click 扩成矩形，方向键移动，F2/双击进入 cell 编辑，直接键盘输入替换，Enter 提交并下移，Tab 提交并右移，Esc 还原原值；编辑中点击其他 cell 先提交。布尔 cell 用 Space 切换而不进入编辑器；select/multiSelect 弹层点击项立即写 LWW；date cell 用 Vue 日期选择器确认后写 `YYYY-MM-DD`。行选择由首列行号区域拖选，Shift 扩选；Delete 清空选中 cells，Backspace 编辑文本为空语义；粘贴 TSV 从 anchor 向右下填充并按 field validator 逐格拒绝非法值，最终只提交一个有合法变更的 commit。字段设置、视图设置、筛选/排序面板都是 Vue 弹层，但确认动作只调用 core commands。

Canvas 交互坐标链固定为 `screen → viewport inverse → slide point →(逐层 parent inverse)→ block local`。RBush 仅取候选，真正命中必须用每个 leaf 的 inverse world matrix 和形状/文本矩形判断；候选按 z-order 从高到低，group 先命中其 AABB 再递归其 children。单击选择，Shift 单击增删选，空白拖出 3px 才开启框选。双击 group 进入该 group 作用域，后续坐标和选择相对 group；单击 group 外一层退出作用域。多选只允许 move/delete/z-order；resize/rotate 只在单选 leaf 或 group 时出现。leaf 显示八向 handle；group 只显示四角 handle 且强制等比缩放，边中点 handle 不渲染，任何非等比 resize 命令被拒绝。旋转手柄以中心为 pivot、默认 15° 吸附，Alt 临时关闭；移动/缩放吸附画布和其他 sibling 的边/中心，阈值 6 screen px，Alt 关闭。pointermove 只写 runtime preview，pointerup 才生成一个 transform commit；Esc 取消 preview 并回到 pointerdown 前。文本 block 双击或 Enter 进入编辑，Enter 插入换行，Esc 提交并回到 canvas-select；shape/image 的属性编辑走 Vue inspector，不把 inspector 状态写入 CRDT。group 的 flipX/flipY 在创建、移动、旋转、缩放全程保持 false；需要镜像时先解组，再对 leaf 使用 flip。

slide rail 点击切换 slide，拖拽重排使用 MovableList move，`Mod-d` 复制 slide 及其 block 的新 id；删除当前 slide 后选择相邻页，最后一页删除时保留一个空 slide。presentation/slideshow 的 Left/Right/PageUp/PageDown/Space/点击是切页快捷键，但 active text editor 或 input 元素获得焦点时这些快捷键不生效；`f` 只在 slideshow 调用 `requestFullscreen()`，用户拒绝 fullscreen 时仍保持窗口内放映。

### 2.2 命令契约：创建、删除、复制、撤销与剪贴板

在 `packages/core/src/commands.ts` 导出 `executeCommand(doc: LoroDoc, command: DocumentCommand, origin: string): void`；每个用户动作映射一个命令或一次连续编辑，命令内部执行所有 CRDT 修改后调用 `doc.commit()`。`DocumentCommand` 的核心判别成员精确为：`replaceTitle`、`insertFlowBlock/updateFlowBlock/moveFlowBlock/deleteFlowBlock/duplicateFlowBlock`、`replaceText/markText`、`insertField/updateField/deleteField`、`insertRow/updateCell/deleteRow`、`insertView/updateView/deleteView/duplicateView`、`insertSlide/updateSlide/moveSlide/deleteSlide/duplicateSlide`、`insertCanvasBlock/updateCanvasBlock/moveCanvasBlock/deleteCanvasBlock/duplicateCanvasBlock`、`groupCanvasBlocks/ungroupCanvasBlocks`。`replaceTitle` 接受 `{start,end,insert}` 并对根 `title` 做 UTF-16 范围替换。文本编辑目标必须显式判别：`type TextTarget = {kind:"flow"; blockId:string} | {kind:"canvasText"; slideId:string; blockId:string} | {kind:"cell"; databaseId:string; rowId:string; fieldId:string}`；`replaceText` 接受 `TextTarget + {start,end,insert}`，cell 目标只允许 text/url 字段；`markText` 只接受 flow/canvasText 目标 + `{start,end,marks}`，表格单元格是纯文本、不存 marks。`duplicateView` 深拷贝 view config、分配新 view id、name 变为 `${source.name} copy` 并插入源视图之后，不复制任何 row；`duplicateSlide` 深拷贝 slide 及其 canvas 子树、所有 id 重新分配并插入源 slide 之后；`duplicateCanvasBlock` 对所选 subtree 递归重分配 id 并按 §2.4 偏移；`updateFlowBlock` 只允许在文本类 `paragraph/heading1/heading2/heading3/bulleted/numbered/todo/quote/code` 之间切换并修改 `align/checked`，保留 `text/children`；切到 todo 时若没有 checked 则补 false，切出 todo 时删除 checked；divider/database/container 不能通过它互相转换，必须新建/删除。命令参数统一使用稳定业务 `id` 与 `before/after sibling id`，数组下标只允许在命令内部临时解析；插入位置为 `{parentId?: string; afterId?: string | null}`，`null` 表示父级开头，未给 parentId 表示根。命令必须返回成功后由调用方订阅/刷新；失败抛出携带业务语义的 `BlockCommandError`，禁止渲染层吞错后静默改文档。

删除与最小结构边界：`deleteFlowBlock` 删除该 block 整棵子树；删除后若 FlowTree 为空，同一 commit 内新建一个空 paragraph，undo 因同一 commit 同时恢复被删 block 和删除该补偿 block。divider 与空容器可删除。数据库 block 删除其内嵌数据库和其子流块；独立 database 文档不提供删除整个数据库的界面。删除 slide 时若无其他 slide，拒绝并提示至少保留一页；删除当前 slide 后当前页切到相邻页（前或后）。删除 view 时不允许删除最后一个 view；删除当前 view 后切到剩余视图首项。删除字段沿用物理映射的原子清理，保留 orphan cell 供 undo。删除 select option 在同一 commit 内从 config 移除，引用该 option 的 cell 保留但隐藏，直到 undo 或重建同 option id；筛选中失效 option 视为空匹配并显示修复提示。

`duplicateBlock` 递归复制，所有 BlockId/field id/row id/view id/option id 重新由 `crypto.randomUUID()` 分配，绝不可保留源 id；Flow 复制保留子树、type、props、text、对齐；canvas 复制保留 transform、style、props、text，group 复制时复制 natural size 和 children；数据库复制生成独立 `DatabaseData.id`、全部字段、行、视图和 view config，view id 重分配，filter/sort/visible/search 重新映射到新 field id。`Mod-d`、右键“复制”和剪贴板粘贴共用同一 `duplicateBlock` 内部逻辑。

剪贴板固定三层：`packages/core/src/clipboard.ts` 导出 `copySelection(selection): ClipboardData`、`pasteClipboard(doc, clipboard, anchor): void`。剪贴板判别类型固定为 `type ClipboardPayload = { type:"blocks"; blocks:RootBlock[] } | { type:"delta"; runs:{ text:DeltaOp[] }[] } | { type:"tsv"; rows:string[][] } | { type:"canvas"; blocks:CanvasBlock[] }`，`interface ClipboardData { schemaVersion:1; payload:ClipboardPayload }`。Flow 整 block 选择复制为 `blocks`；流内跨 block 文本选择复制为保留 marks 的 `delta`（不复制块边界），粘贴插入为单个新 paragraph 再允许用户切 block。flow cut 使用删除命令并在成功后清空剪贴板。Grid 复制为 `tsv`，按当前可见字段导出；粘贴 TSV 从 anchor 向右下填充并按目标字段校验，非法格拒绝并给出汇总。Canvas 复制为所选 subtree 的 `canvas`，粘贴放在 slide 指针或 selection anchor，新 id 全量分配，fit 缩略图、group 和 z-order 一并复制。系统剪贴板始终写入对应纯文本/TSV（canvas 写纯文本摘要，不写可执行 JSON）；内部剪贴板只保存 `ClipboardData`。剪贴板数据携带 `schemaVersion:1`，版本不匹配拒绝并提示，跨文档结构不合法拒绝。

undo/redo 只由 Loro `UndoManager` 管理：每个命令一个 commit，本地输入与命令天然成为撤销单元；远端 update 不加入本端 undo 栈，`Mod-z/Mod-y` 不回退其他人的编辑。剪贴板粘贴、重复和多选批量操作若实现为一个 commit，则整批为一个 undo 单元；拖拽 canvas 在 pointerup 提交一个完整 transform，整次移动为一个撤销单元。撤销/重放后渲染层必须丢弃该 block 的 layout/projection/RBush 缓存，按事件 path 重建，不得保留旧高度或 AABB。

### 2.3 排版样式、字体与命中几何契约

`BlockTextStyle`、字体 token 和全部默认值必须集中定义在 `packages/pixi-editor/src/text/style.ts`，不允许各 renderer 自行决定：

```ts
type FontFamilyToken = "sans" | "serif" | "mono";
interface BlockTextStyle {
  fontFamily: FontFamilyToken;
  fontSize: number;
  fontWeight: 400 | 500 | 600 | 700;
  lineHeight: number;      // multiplier
  textColor: string;       // #RRGGBB
  codeFill: string;        // inline code background
  linkColor: string;       // #RRGGBB
  align: "left" | "center" | "right";
  maxWidth: number;
}
const FONT_STACK: Record<FontFamilyToken, string> = {
  sans: '"Inter", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Noto Serif SC", "Songti SC", Georgia, serif',
  mono: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
};
const TEXT_COLOR = "#111827", MUTED_COLOR = "#6B7280", LINK_COLOR = "#2563EB", CODE_FILL = "#F3F4F6";
```

Flow 的样式由 `type` 推导，`props.align` 只覆盖 `align`；根 title 固定左对齐。精确规格为：title `40/700/1.2`（下间距 16）；heading1 `32/700/1.25`（上 24 下 8）；heading2 `24/600/1.3`（上 20 下 6）；heading3 `20/600/1.35`（上 16 下 4）；paragraph/bulleted/numbered/todo `16/400/1.6`（上下各 4）；quote 同字号但左侧 3px `#D1D5DB` 边、padding-left 12、文字 `#374151`；code `14/400(mono)/1.55`（上下左右各 12，背景 `#F9FAFB`，圆角 8，无行号）；divider 高 13、上下 margin 12、中间 1px `#E5E7EB` 线；footer container 顶部 1px `#E5E7EB`、上下 12，文字 `14/400` 使用 MUTED_COLOR；section container 无额外视觉。正文内容宽 `min(720, max(320, viewportWidth - 48))`，文档列在视口中居中；每级嵌套增加 24px 左缩进，列表 marker 占 24px。代码块内部换行使用 `\n`，水平超出显示横向滚动而非改变 CRDT 文本。行内 mark：bold 700、italic、underline 1px、strikethrough 1px、code 使用 mono 14 与 CODE_FILL 背景，link 用 LINK_COLOR 且 underline；`color` 只接受 `#RRGGBB`。

Canvas text 的样式来自自身 props：`fontSize` 默认 24、范围 8–256；`fontFamily` 对应上述 stack；默认 `400`，mark bold 使用 700；lineHeight 固定 1.4。文本内容盒为 `transform.width - 24` × `transform.height - 16`（左右 padding 12、上下 8），超出 clip 并显示省略号；`horizontalAlign` 与 `verticalAlign` 按内容盒对齐，rotation 在 block 中心。Canvas 文本颜色取 `style.fill`（默认 `#111827`），`style.stroke` 不用于文字。shape 的 `style.fill` 默认 `#E5E7EB`，`stroke` 默认 `#374151`，`strokeWidth` 默认 2；line/arrow 忽略 fill，使用 stroke；slide background 默认 `#FFFFFF`，只接受 `#RRGGBB`。表格字体固定 `14/400/1.2`，header `14/600/1.2`，cell 左右 padding 8、上下 6，rowHeight 32；默认 field 宽 160、行号列 48、header 高 32；文本 cell 单行超出截断，数字右对齐，checkbox 居中，select 左侧 8px 色点。

`layoutRichText` 的精确签名是 `layoutRichText(delta: Delta<string>[], style: BlockTextStyle, maxWidth: number, measure: MeasureText): RichTextLayout`，其中 `MeasureText = (text: string, style: BlockTextStyle) => number`。生产 `measure` 用 Canvas 2D，字体字符串严格为 `${italic ? "italic " : ""}${weight} ${fontSize}px ${FONT_STACK[family]}`，并在 `document.fonts.ready` 之后首次布局；node 测试注入固定宽度 measure。`RichTextLayout` 至少导出 `lines: { start: number; end: number; y: number; height: number; width: number }[]`、`runs: { start: number; end: number; x: number; width: number; attributes: TextMarks }[]`、`height`、`hitTest(point: {x:number;y:number}): number`、`caretRect(offset: number): {x:number;y:number;width:number;height:number}`、`selectionRects(anchor: number, focus: number): Rect[]`。所有 offset 都是 UTF-16；换行点只能落在 grapheme 边界，禁止拆开代理对、组合字符或 emoji ZWJ sequence。caret 宽 1.5px、颜色 `#111827`；selection 填充 `#BFDBFE` alpha 0.5；peer selection 使用 peer 颜色 alpha 0.25。

几何推导固定：flow 每行高度为 `fontSize * lineHeight`，block 高度为所有 line 高度加上下间距；文本布局不含 block margin。caret `y` 用 line 顶 + `(lineHeightPx - fontSize) / 2`，selection rect 覆盖整行高。点击和拖选用 line box 的 `[y, y+height)` 与 x 区间判断；点击行尾取该 line 最大合法 offset。canvas 文本同一布局器，`maxWidth` 为内容盒宽，clip 使用内容盒；表格文本不调用 full layout，单行测量后截断并缓存 `{text, styleHash, maxWidth}`。

换行算法也必须固定，不能只写“自动换行”：先把 Delta 拆成带 marks 的 grapheme 序列，`\n` 强制换行；再按 `Intl.Segmenter(..., {granularity:"word"})` 产生 word token，并按 Unicode script 把 Han/Hiragana/Katakana/Hangul 的每个 grapheme 视为独立 token。ASCII 字母/数字/下划线连续串、URL 和代码标识符保持 word token 不拆；空白 token 允许在其后断行；Latin 单词只在 token 前后断行，超过 maxWidth 的单词从 grapheme 边界硬断；CJK token 每个 grapheme 后可断；ASCII 标点附着前一个 word token，避免行首出现 `, . ; : ! ? ) ] }`。每个 token 用对应 marks 的 `MeasureText` 宽度累加，超过 maxWidth 就换 line；同一 line 可由多个不同 marks 的 run 组成。这里不承诺完整 UAX #14，只覆盖产品需要的拉丁、CJK、emoji、URL 和显式换行；不实现的断行规则不得在 UI 中暗示支持。

### 2.4 新建默认值、插入位置与空状态

所有新建命令的默认值集中在 `packages/core/src/defaults.ts`，禁止在 Vue 组件或 renderer 内拼装。默认值精确如下：

| 操作 | 默认 props/transform | 插入位置与完成后选择 |
|---|---|---|
| 新建 paragraph/heading1/heading2/heading3/quote | `props.align="left"`，`text=[]`，`children=[]` | 当前 sibling 之后；无 selection 时追加到根；完成后 caret 在新 block offset 0 |
| 新建 bulleted/numbered/todo | 同上；todo 额外 `checked=false` | 同上 |
| 新建 code | `props.align="left"`，`text=[]`，`children=[]` | 同上；进入 text mode |
| 新建 divider | `props={}`，`children=[]` | 同上；完成后保持 block-select |
| 新建 container | `props.role="section"`，`children=[]` | 同上 |
| 新建 database block | `DatabaseData.id=randomUUID()`（独立 database 文档固定 `main`）；`name="Untitled database"`；fields 为 `name`(text) 与 `status`(singleSelect，options 见 seed)；rows=[]；views=[新 grid view `grid`] | 当前 sibling 之后；完成后选中第一个 cell |
| 新建 slide | `props.background="#FFFFFF"`，`children=[]` | 当前 slide 之后；完成后切换为它 |
| 新建 canvas text | `transform={x:120,y:120,width:480,height:160,rotation:0,flipX:false,flipY:false}`；`style={fill:"#111827",opacity:1}`；`props={verticalAlign:"top",horizontalAlign:"left",fontSize:24,fontFamily:"sans"}`；`text=[]` | 当前 slide 顶层末尾（最上层）；完成后单选并进入 text mode |
| 新建 canvas shape | `x=320,y=180,width=320,height=180`，其余 transform 同上；`shapeKind="rect"`；`style={fill:"#E5E7EB",stroke:"#374151",strokeWidth:2,opacity:1}` | 同上；完成后单选 |
| 新建 canvas image | `x=240,y=120,width=640,height=360`，其余 transform 同上；`fit="contain"`；`style.opacity=1` | 同上；`src` 必须由用户输入或拖入合法 http(s)/同源 URL，空 URL 不创建 |
| 新建 group | transform 为选中子块 world AABB；`naturalWidth/naturalHeight` 等于 AABB 宽高；`style.opacity=1` | 顶层或当前 group 末尾；完成后选中 group，作用域进入该 group |

新建 text block 的 Enter 拆分规则固定：paragraph/heading/quote 产生 paragraph；bulleted/numbered 产生同类型空 block；todo 产生 unchecked todo；code 的 Enter 是换行，`Mod-Enter` 结束 code 编辑。若当前 block 有 children，Enter 只在自身文本末尾拆出 sibling，不自动把 children 迁走；用户拖动/缩进才改变父子关系。Tab 的缩进上限为 depth 8，超过后忽略并在 UI 提示；divider 不能成为父级。

新 field 默认 `{name:"Field", type:"text", config:{}}`，新 row 默认 `{createdAt:Date.now(), cells:{}}`，新 view 默认 `{visibleFieldIds:所有 field id, filters:{op:"and",rules:[]}, sorts:[], searchText:""}`；view `type` 创建后不可变，切换视图形态必须新建 view，`updateView` 只改 name 和 type 对应 config 的合法字段；grid fieldWidths={}，gallery coverFieldId=首个 attachment 字段或 null，form formFieldIds=所有 field id、requiredFieldIds=[]，gantt startFieldId/endFieldId=首个 date 字段、progressFieldId=首个 number 字段或 null，kanban groupByFieldId=首个 singleSelect 或 null，calendar dateFieldId=首个 date 或 null。新建 view 追加到 views 末尾并切换；新建 field 追加到 fields 末尾，并追加到所有 view 的 `visibleFieldIds` 与 `formFieldIds` 末尾，保证不会创建后不可见；field `type` 创建后不可变，改名和改 select options/precision 走 config 更新，改变类型必须新建字段并手动复制值，避免隐式 cell 迁移。新建 row 追加到 rows 末尾且默认选中首格；新建 view 后若当前视图无效，回退到第一个合法视图。

复制/粘贴产生的 canvas block 从未偏移的 transform 开始是错误的：必须在同一父级内整体加 `+16,+16`，若将越过父级边界则改为 `+16,-16`；slide 复制插入到源 slide 之后；group 复制时先复制 children 的本地 transform，再以同一 AABB 复制 group，不能重新计算导致子块位置漂移。所有新建/复制完成后必须返回可判定的结果：新 id 列表、插入后的顺序路径、应设置的 selection；调用方不得再自行猜 id 或下标。

空状态固定：document 的根 FlowTree 永远至少一个 FlowBlock；空白新建和删除到空时补一个空 paragraph；presentation 永远至少一个 slide；database 至少一个 view，rows 可为 0，fields 允许删除到 0。空文本仍渲染 line box 和 caret；零字段 database 显示 view 工具条与“+ New field”“+ New row”空态，不自动重建 seed 字段；零行但存在字段时显示 header 和“New row”行。任何删除/撤销操作结束后若违反这些边界，必须在同一命令内补齐或拒绝命令。









### 3. 建立纯查询与七种视图投影

在 `packages/core/src/views/project.ts` 实现 `projectRows(database: DatabaseSnapshot, view: ViewSnapshot): RowProjection`，输入不可变 snapshot，输出稳定 row id 列表及分组/时间布局所需派生值；搜索、过滤、排序、视图切换均不修改 Loro。所有视图严格按 `filters → sorts` 计算；**只有 `type==="search"` 的视图在 filters 之后额外应用 `searchText`**，其他视图即使配置里有残留 searchText 也忽略，避免从搜索视图切回 grid 时被隐式过滤。空 filters/search 是恒等步骤。排序比较器固定为跨浏览器确定性：空值（null、空字符串、空数组）在 asc/desc 下**都排最后**；text/url 用 UTF-16 code unit 顺序而不是 localeCompare，number 用数值，date 用 ISO 字符串字典序，checkbox 用 false<true，singleSelect 用 option 在 config 中的索引，multiSelect 用第一个选中 option 的索引再按选中数量，attachment 用首个文件名 code unit；所有比较相等的行按基础 `rows` 顺序稳定排列，因此不同 peer 得到同一结果。filter 的 `contains/notContains` 对 text/url 使用 NFKC 小写子串，`eq/neq` 对 text/url 也使用 NFKC 小写相等；select 的 eq/neq 用 option id，不比较 label。

- grid（基础视图）：按 filters + sorts 输出可见行，列只取 `visibleFieldIds` 且**列顺序就是该数组顺序**，拖列头重排只改 `visibleFieldIds`；列宽写 `fieldWidths`。基础视图不是第八种类型：显示/隐藏字段、加筛选、加排序后的 grid 就是基础视图配置。
- search：`searchText` 去除首尾空白后 NFKC + lowercase，对**全部字段**匹配，不受 `visibleFieldIds` 限制；text/url/select label 用子串，number 用十进制字符串，date 同时匹配 ISO 字符串，attachment 匹配文件名。每个 row 的标准化搜索串按 cell revision 缓存，查询只做 contains。匹配摘要在结果行显示命中的字段与首个 substring；score 为 exact=100、prefix=50、contains=10，多个字段求和。filters 先于 search；search view 在 `sorts` 为空时按 score desc、基础 row 顺序打破平局，有显式 sorts 时严格按 sorts；非 search 视图始终按 sorts（空 sorts 保持基础 row 顺序），不使用相关性排序。
- gallery：复用过滤排序结果，按 `coverFieldId` 的首个 attachment 生成卡片 cover，缺图显示首字段文本占位。
- kanban：要求 `groupByFieldId` 指向 singleSelect；按 options 顺序分组，未设值进入 `No value`，拖拽跨列只写该单元格，列内排序写回共享 rows 顺序。
- form：主体仍由 Pixi 绘制字段标签、值、必填标记和提交按钮；文本输入走 `TextInputController`，select/multiSelect/date 的选项弹层可用 Vue，但值提交只调用 core commands。按 `formFieldIds` 生成一条记录的编辑表单；创建模式按同序生成空表单，提交只创建一行，成功后清空表单并保留 form view，不自动切换，不保存另一份表单数据。`requiredFieldIds` 中字段为空时禁止提交，按 formFieldIds 顺序在首个错误字段下显示红色错误文案并聚焦；select 的“空”是 null/[]，text/url 是空字符串，number 是 null/NaN，date 是 null，attachment 是 []。
- calendar：要求 date 字段；以本地时区渲染月/周两种日历定位，日期-only 字符串按日历日而不是 UTC 时间戳计算；编辑器先实现月视图和周一起始，周视图复用同一周行投影。同一天事件按有 date 的行顺序 stack，显示最多 3 条和 `+N more`，点击日期空白创建该日期行。
- gantt：要求 start/end/progress 字段；start/end 都是包含端点的日期-only 值，跨度为 `end - start + 1` 天；缺失任一日期行进入 unscheduled，不绘制任务条；start>end 时交换仅用于显示，不改数据；progress clamp 到 0–100 仅用于绘制。重叠任务按 row 顺序做 first-fit lane，lane 数决定左列高度。
- 所有视图共用 `visibleFieldIds + filters + sorts`；只有 search view 额外使用 `searchText`。同一次 cell 写入后，各视图从同一 Loro event 重新计算，不能各自维护可写副本；无效 view 配置不崩溃，相关区域显示具体缺少的字段类型和“修复视图”动作。筛选面板是可递归编辑的 `FilterGroup` 树，最多 3 层，group 可切 AND/OR、可增删规则和子组；规则构造器按字段类型只提供合法 operator，sort 面板最多 3 个 key 且同一 field 不重复，显示字段面板用 checkbox + 拖拽重排并回写 `visibleFieldIds`。

### 4. 实现可复用的 Delta 文本布局与原生输入桥

仓库没有现成布局器；在 `packages/pixi-editor/src/text/layout.ts` 新增 `layoutRichText(delta: Delta<string>[], style: BlockTextStyle, maxWidth: number): RichTextLayout`。先按 `bold/italic/underline/strike/code/link/color` 拆 run，再用 `Intl.Segmenter` 的 word + grapheme 分段；使用与 Pixi `Text` 完全相同的字体参数在 Canvas 2D 上测量。显式换行、英文单词、CJK 字符和 emoji 均返回带 UTF-16 `[start,end)` 的 glyph/run/line 记录，`RichTextLayout` 必须提供 `height`、`hitTest(point): number`、`caretRect(offset)`、`selectionRects(anchor, focus)`。link 只保存 LWW URL 字符串，样式 mark 配置为 bold/italic/underline/strike/code 的 `expand: "after"`，link 的 `expand: "before"`。

把每个视觉 line-run 渲染为缓存的 Pixi `Text`，caret/selection/拼写无关装饰用 `Graphics`；文本 Delta 或宽度改变时才重新测量，移动、滚动和缩放只改 Container transform。不使用 `HTMLText`（异步栅格化且没有编辑命中模型）或 `BitmapText`（CJK atlas 不合适）。

在 `packages/pixi-editor/src/text/input.ts` 实现单一 `TextInputController`，将一个透明 textarea 绝对定位到 caret 附近（宽 1px、高 lineHeight、opacity 0、`caret-color: transparent`、字体与编辑器一致），接管 `beforeinput`、composition、copy/cut/paste 和键盘事件。普通输入按当前 selection 计算最小 replace diff 后调用 LoroText；粘贴纯文本先规范化 CRLF 为 LF。IME compositionstart 固定原始 range，compositionupdate 只画本地临时文本，compositionend 用最终字符串执行一次 CRDT replace，cancel 则丢弃临时文本；不可逐 compositionupdate 写 CRDT，也不可让 beforeinput 与 compositionend 双写。粘贴仅在 clipboard 为纯文本/TSV 时启用，不读取 HTML。

文档 selection 为 `{ anchor: { blockId, offset }, focus: { blockId, offset } }`，表格和 slide 文本为单 block range。只允许 grapheme 边界的 UTF-16 offset。Enter 在 caret 拆 block 并迁移后半 Delta，完成后新 block offset 0 为 focus；Backspace 在空 selection 且 offset=0 时只与**前一个 sibling 文本 block**合并，若前一个是 divider/database/container 或没有前一个则 no-op，绝不因 Backspace 删除表格。Delete 在文本末尾同理只与下一个 sibling 文本 block 合并，否则 no-op。跨 block 删除先删除完全覆盖的 block；两个端点都是文本时把首尾剩余 Delta 合入首 block，任一端点是非文本时不做 Delta 合并，删除范围后把 selection 放到删除位置之后的首个 block 起点；若整个文档被删空，命令层补一个空 paragraph 并把 caret 放在 offset 0。Arrow/Home/End/Shift 扩展遵循布局记录，跨行 Up/Down 以 caret x 命中相邻行。`Mod-z/Mod-y` 走 Loro `UndoManager` 的本地 undo，不自建反向操作栈。

### 5. 渲染 Word-like 文档与七种表格视图

在 `packages/pixi-editor/src/document/DocumentRenderer.ts` 通过 `FlowLayoutIndex` 维护可见 block 前序，不在事件后重新展平全树；按 depth、block 样式和文本布局计算单 block height，由 AVL 前缀和提供 y。缓存 `{blockId, width, deltaRevision}` 对应布局，只创建 viewport 上下各 400px 的 block Container；slash 菜单、块拖柄和格式工具栏由 Vue 定位到 block 屏幕矩形，菜单动作仍走 core commands。支持文本样式、todo 勾选、divider、code 等宽字体、列表编号、container/footer 以及 database block 的嵌入 renderer。

在 `packages/pixi-editor/src/database/DatabaseRenderer.ts` 统一消费 `RowProjection`：固定表头与首列，其他 grid 行列双向虚拟化；按字段类型绘制 text/number/checkbox/select/date/url/attachment。单击选格、双击/F2 编辑、直接输入替换、Enter 向下、Tab 向右、Esc 还原；文本类单元格复用 `TextInputController` 的单行模式；select/multiSelect 选项弹层用 Vue。复制/粘贴使用 TSV 矩形区域，按目标字段校验 number/date/select，任何非法单元格拒绝该格并汇总提示，其余合法格在同一 commit 写入。列宽、列顺序、显隐、筛选和排序写入当前 view config，不修改基础 rows。URL 单元格普通单击选中，`Mod+Click` 用 `window.open(url, "_blank", "noopener,noreferrer")`；attachment 单击选中，`Mod+Click` 同样打开首个文件。

表格 CRUD 入口固定：最右侧“+”列头添加 field，字段头菜单提供 Rename/Configure/Delete；底部“+ New row”添加行，首列行号右键或拖柄提供 Insert above/Insert below/Delete，行拖拽只在无 filters/sorts 时启用并写 MovableList；视图 tab 栏提供 `+` 新建、双击重命名、右键 Duplicate/Delete，点击 tab 只改本地 currentViewId，不写 Loro。所有菜单/弹层是 Vue DOM，提交动作只调用 core commands；删除最后一个 view 被拒绝，删除字段按原子清理规则处理，删除行同时删除其 cells。database 嵌入文档时复用同一 DatabaseRenderer，view tab 与表格同层显示；database block 高度取当前 view 的投影高度，view 切换、filter/search/字段变化会让该 block 高度失效并更新 FlowLayoutIndex，普通 cell 更新不重排整个文档。

七种 view 使用同一选中行、字段编辑器和 projectRows：

- gallery 以 `coverFieldId` 加载第一张附件图片，CORS/404 走占位；表单模式按 `formFieldIds` 画字段标签和值，提交创建一行。
- kanban 单列虚拟滚动，拖拽跨组修改 select 值；同列拖动通过 MovableList move 改基础行序，filters/sorts 存在时禁止同列手动排序并显示原因，避免视图顺序与投影顺序矛盾。
- calendar 使用本地月视图、周一起始、六行网格，点击日期创建该日期单元格；gantt 的日刻度范围覆盖显示行的最早 start 至最晚 end，左右拖拽只改 start/end，进度手柄只改 number progress；缺失配置时在 Pixi 内显示具体字段要求，不空白崩溃。
- search 输入 200ms debounce 后写当前 view 的 `searchText`，匹配字段摘要用 Pixi Text 高亮；结果数量为 0 时显示空态与清除条件动作。

### 6. 实现独立 PPT-like 自由画布与放映

在 `packages/pixi-editor/src/presentation/PresentationRenderer.ts` 维护左侧 slide rail、中央 1280×720 world、selection/handle/guide 三层 overlay。viewport 初始 contain-fit，Ctrl+wheel 以指针为中心缩放，Space+拖拽或中键平移；所有命中通过 `toLocal` 转到 slide 坐标，浏览器窗口缩放不得改变 CRDT transform。

slide rail 为每张 slide 生成 160×90 `RenderTexture` 缩略图，只有发生变更的 slide 才重建其缩略图；rail 频控：同一 rAF 内多次变更加载一次，缩略图纹理在 slide 删除/卸载时 `destroy(true)`。rail 内支持选择、新增、复制、删除和 MovableList 拖动排序。主画布按 MovableList 顺序绘制 shape/image/text/group，group 以 Container transform 递归组合子块；图片通过 `Assets.load(src)` 按绝对 URL 去重缓存，CORS 拒绝、404、解码失败都显示带 URL 的占位框，不阻塞其他 block 渲染；重复 URL 不重复下载。

实现点击选择、Shift 多选、空白框选、八向 resize、旋转手柄和移动。leaf 用八向 handle；group 只用四角 handle 且等比缩放，边中点 handle 隐藏。拖拽过程中只更新本地 Container preview；pointerup 把每个选中 block 的完整 transform 在一个 commit 写入。移动默认吸附到其他 block/画布的边与中心，显示 Pixi guide，按 Alt 禁用；Arrow 移 1、Shift+Arrow 移 10，`Mod-d` 复制，`Mod-]/Mod-[` 调整一层，`Escape` 退出文本或选择。resize 到负尺寸时交换对应边并翻 `flipX/flipY`，最终 width/height 始终非负；group 的 flip 永远保持 false，非等比 resize 直接拒绝。文本双击复用 Delta 编辑器，shape 没有 text schema 不进入文本编辑；`Mod-g` group、`Mod-Shift-g` ungroup，转换只修改父子关系及必要的本地 transform，保持世界坐标；ungroup 使用 §2 的 `group_not_uniform` 与 scale 烘焙规则。

放映模式仍由 Pixi 绘制：隐藏编辑 overlay 的 read-only renderer 按当前窗口 contain-fit，Left/Right、PageUp/PageDown、Space 与点击切页，Home/End 到首末页，`f` 请求/退出 browser fullscreen，`Escape` 退出放映。slide 切换不操作 Loro，当前 slide id 与 viewport 只属于 local UI state；协作者移动 block 时编辑与放映都订阅同一 Loro event 更新。

### 7. 用派生索引和局部失效证明增删改性能

在 `packages/core/src/events.ts` 将 Loro subscribe 的 DiffEvent path 归一成 `ChangeSet { structural:boolean; blockIds:Set<string>; databaseIds:Set<string>; fieldIds:Set<string>; rowIds:Set<string>; slideIds:Set<string>; textIds:Set<string>; origin?:string }`。首次 load 允许一次全量 materialize；之后禁止每个事件调用 `doc.toJSON()` 或重新创建全部 Pixi 对象，只按 path 读取变化容器并更新对应索引。

在 `packages/pixi-editor/src/runtime.ts` 定义非持久化 `BlockRuntime { id:string; revision:number; container?:Container; parentId?:string; depth?:number; y?:number; height?:number; worldTransform?:Matrix; aabb?:Rectangle; selected:boolean; hovered:boolean; editing:boolean }`。`parentId/y/height/worldTransform/aabb` 都可从逻辑快照重算；selection/hover/editing 是本地 UI，远端 selection 只放 EphemeralStore。任何 JSONL encode 都不得读取 BlockRuntime。

**文本不再实现第二套 piece table。** VS Code `PieceTreeBase` 已核实使用 original/change buffers、piece 的 length/lineFeedCnt 和红黑树子树元数据；LoroText 已提供 B-tree、UTF-16 index、`(peerId,counter)` op id、DAG 增量 merge 和 append-only changes。两者叠加会要求维护两套 offset/undo 映射，因此只复用其“缓冲追加 + 平衡树元数据 + cache validate”思想于以下派生布局。

在 `packages/pixi-editor/src/document/FlowLayoutIndex.ts` 新增一棵 augmented AVL：每个可见 flow block 一个 node，存 `height` 和子树 `totalHeight/totalCount`，`y` 是前序前缀高度。文本或字段变化只重排该 block；高度改变沿 AVL 更新元数据，插入/删除节点更新深度和父链接。初始化 O(N)，单 block 高度更新/单节点插入/删除 O(log N)，含 k 个节点的子树移动 O(k log N)，按 scrollY 定位 O(log N)，渲染 O(log N + k visible)。嵌套只增加 depth/缩进，不创建多维 JSON 数组。database block 的高度依赖当前 view 的投影结果：view 切换、filters/search/sorts、visible fields、字段配置、行/单元格变化都可能改变该 database block 高度；这些事件必须使对应 database block 的 height 失效并更新 AVL，其他普通段落只更新自身。

在 `packages/pixi-editor/src/presentation/CanvasSceneIndex.ts` 使用 `rbush` 存旋转后 world AABB 和 z-order。普通 transform 更新先移除旧 AABB 再插新值；group transform 变化只重算其后代 world matrix/AABB，子孙本地 transform 不变。典型查询/插入/删除 O(log N)，命中候选按逆 z-order，再用各自 inverse world matrix 和形状 contains 精确测试；group 先命中世界包围盒，再递归子级。渲染只取 viewport 空间查询结果。

在 `packages/pixi-editor/src/database/GridGeometry.ts` 固定默认 rowHeight=32，滚动行号直接 `floor(scrollY/32)`；列宽用 Fenwick tree 维护前缀和，列 resize O(log C)、x→column O(log C)、viewport 输出 O(log C + k visible)。`rowById/fieldById/viewById` Map 提供 O(1) id 读取。cell 更新先 O(1) 改 normalized record；若字段不影响当前 view 的 visible/search/filter/sort/group/date/cover，仅重绘该 cell；否则重跑 `projectRows`，过滤 O(R)，排序 O(R log R)，并只 patch 新旧 projection 的增删移行。view 配置改变才使该 view projection 失效，不影响其他 view cache；field name/type 不可变但 config（select options、precision）变化会清除该 database 的 row search cache 并让所有引用该字段的 projection 失效；字段删除同样使所有 view cache 失效，但只影响该 database 的 blocks。

文本输入只计算当前 textarea 新旧值的公共前后缀并产生最小 replace，成本 O(输入片段长度)，LoroText 内部局部合并；glyph measure cache key 为 `{font,fontSize,fontWeight,fontStyle,segment}`。`packages/pixi-editor/src/text/layoutCache.ts` 的 `IncrementalTextLayout` 对普通输入执行局部重排：定位上一布局中编辑起点所在 line，只重建该行到块尾的 styled runs；重算 line break 时，若某条新 line 的 `[start,end]` 与旧 line 经编辑长度平移后的 boundary 相同，则复用后续旧 line/run box，只整体平移 y。若到块尾仍无法稳定（例如宽度/style 变化或长段重排），回退纯 `layoutRichText` 全 block 计算。字体、fontSize、宽度、marks 改变一律全 block 重排；代码块按行缓存，编辑一行只重排该行。最坏仍是 O(block 文本长度)，典型编辑 O(编辑长度 + 受影响行数)，整文档永不全量 reflow。

| 操作 | 必须执行的持久化工作 | 派生/呈现工作 | 禁止出现 |
|---|---|---|---|
| 输入一个字符 | 当前 LoroText replace + 一个 commit | 当前 block layout、AVL 高度、可见行纹理 | 全文档 toJSON、全文档换行 |
| 插入/删除 flow block | 一个 Tree create/delete | O(log N) AVL 更新、viewport patch | 重写后续所有 block id/y |
| 修改普通 cell | 当前 cells[fieldId] 写入 | Map O(1) + 当前 cell patch | 无条件重算七种视图 |
| 修改排序字段 | 当前 cell 写入 | 当前 view O(R log R) 投影 | 修改其他 view/复制 rows |
| 移动 canvas block | 一个完整 transform LWW | RBush reinsert + Container transform | 每 pointermove 写 CRDT |
| 移动 group | 一个 group transform LWW | 后代 matrix/AABB，数量 O(k) | 改写每个子 block 本地 transform |
| 导出 JSONL | 无 | O(N) canonical encode | 每次编辑写 JSONL |
| 持久化协同更新 | append 原始 update batch | 定期 snapshot compaction | 每键全量 JSON/全量 snapshot |

所有 scene updates 在下一个 requestAnimationFrame 前只标 dirty；同帧多次 cell/text event 合并。block/cell Container 与 Graphics 按类型池化，离屏释放 `Text` 引用但保留有界 LRU layout/glyph cache；每类缓存设明确上限：文本 layout 500 blocks、表格 projection 每个 database 最近 5 views、缩略图最近 30 slides、纹理只保留 Assets cache 当前文档引用。超过上限按 LRU destroy 对应 Pixi 资源，不能只删 Map key 留 GPU texture。

### 8. 建立 Pixi 生命周期、Vue 壳与本地优先会话

在 `apps/web/src/components/EditorHost.vue` 按路由元数据 kind 创建对应 renderer，三者共享一个 `PixiSurface` composable：`extensions.add(CullerPlugin)`，`await app.init({ resizeTo: host, preference: "webgl", autoDensity: true, resolution: Math.min(devicePixelRatio, 2), antialias: true, autoStart: false })`，把 `app.canvas` 添加到 host。变更经一个 requestAnimationFrame 合并调用 `app.render()`，后台标签页暂停；切换路由时取消订阅、释放纹理，并 `app.destroy({ removeView: true, releaseGlobalResources: true }, { children: true })`。

`apps/web/src/pages/HomePage.vue` 提供三种明确入口“新建文档 / 新建多维表格 / 新建演示文稿”。点击后在同一次事件中：创建新的 `LoroDoc` 与随机 peer → 调用 `initializeDocument(doc, kind)` → 写本地 IndexedDB checkpoint（snapshot+pending）→ `POST /api/documents {kind, snapshotBase64}`；POST 成功后用返回 id 跳转 `/d/:id`，POST 失败则删除本地临时 checkpoint 并停留首页显示错误。`apps/web/src/stores/session.ts` 负责文档 metadata、连接状态、当前 view/slide 和 ephemeral peers；Pixi scene 与 LoroDoc 使用 `markRaw`，Vue 只保存本地 UI 状态及轻量版本号，不用 Vue 响应式复制整份文档。

在 `apps/web/src/collab/session.ts` 为每个打开文档创建随机 peer 的 `LoroDoc`。IndexedDB `visionary-local` 使用两个 object store：`checkpoints` keyPath=`documentId`，值 `{documentId, snapshot, pending, seq, savedAt}`；`updates` keyPath=`[documentId,seq]`，值 `{documentId, seq, bytes, createdAt}` 且按 documentId 建 index。

启动顺序固定为：读 checkpoint；按 seq 升序 import snapshot → pending → 全部 updates；创建 `const store = new EphemeralStore(30_000)`，再创建 `LoroWebsocketClient`，用 `new LoroAdaptor(doc)` join `%LOR` room，用 `new LoroEphemeralAdaptor(store)` join 同一 room id 的 `%EPH` room，并依赖官方 client 自动 reconnect/rejoin。每次 `subscribeLocalUpdates` 的增量 bytes 进入 100ms 合并队列，flush 时在单 IndexedDB transaction 中按递增 seq 写入 `updates`；`visibilitychange=hidden` 立即 flush，页面崩溃最多丢失最后 100ms 的本地增量（联机时该增量仍可能已被服务端持久化）。远端 `doc.subscribe` 只把 `remoteDirty=true`，禁止每事件写全量 snapshot。

checkpoint compaction 在“累计 300 条本地 updates / 本地 updates 总量 >2 MiB / 远端变更后 5s 静默 / 页面隐藏”触发，且同一时刻只允许一个 compaction：先 flush 队列并记录 `lastSeq`；同步执行 `doc.export({mode:"snapshot"})`、`doc.exportPendingUpdates()`（两调用之间不得有 await/编辑）；然后在一个 IndexedDB transaction 写 checkpoint 并删除该 documentId 下 `seq <= lastSeq` 的 updates。pending 为 undefined 时必须存 null；写事务失败则保留旧 checkpoint 和全部 updates。成功后最多保留一个 snapshot + 一个 pending + 尚未合并的增量，不保留无限历史。离线可继续编辑，reconnect 后由官方 adaptor 交换 VersionVector 和缺失 updates。

presence key 使用随机 `doc.peerIdStr` 而非用户 id。值为 `{ user: { name, color }, target: { kind, blockId?, slideId?, databaseId?, viewId?, rowId?, fieldId? }, anchor?: string, focus?: string }`；文本 anchor/focus 是 Loro `Cursor.encode()` 的 base64，接收端 decode 后用 `getCursorPos` 转成最新 UTF-16 offset，cell/block 选择只传稳定 id。因为 field/row/view id 按 database 作用域，grid 的 peer 目标必须同时带 databaseId，禁止仅凭 fieldId 推断。收到 cursor decode 失败、目标 block/row/field 已删除、view 不存在的 presence 时立即删除该 key，不渲染幽灵光标；peer 的 user.name 为空时显示 `Anonymous`，color 非法时用固定 `#64748B`。30 秒 timeout 自动清理；本地 UI 名称和颜色只存 localStorage，不进持久 CRDT。

### 9. 实现 ASP.NET Core 10 官方 Loro 协议 Recv 与持久化

在 `packages/protocol` 放 TypeScript 消息 fixture；在 `apps/server/Protocol/LoroProtocolCodec.cs` 实现相同协议 version 1：4-byte `%LOR`/`%EPH` magic、LEB128 varUint/varBytes/varString、room id 最大 128-byte、消息 `0x00..0x08`、8-byte batch id、**262144-byte（256 KiB）**单帧/重组消息上限、10 秒 fragment 重组 timeout，以及文本 `ping`→`pong`。WebSocket 接收循环必须按 `EndOfMessage` 重组 WebSocket fragmentation，再交给协议 decode；重组后超过 262144 bytes 直接关闭 1009，不尝试解析。非法 magic/varint/协议 fragment 关闭 WebSocket 1002；`Leave` 只把 socket 从该 room 的成员集合移除，不删除文档；update 超限 Ack `0x05`，未 join Ack `0x03`，无效 Loro bytes Ack `0x04`，成功 Ack `0x00`。文本帧只允许精确 `ping`/`pong`，其他文本帧关闭 1003。

在 `apps/server/Collaboration/DocumentRoom.cs` 用单 `SemaphoreSlim` 串行化该房间的 LoroCs native doc 操作、checkpoint load/save 和广播。`LoroCs 1.18.0` 对应 FFI 已确认具有 `ImportBatch/Import`、`ExportUpdates(VersionVector)`、`ExportSnapshot`、`ExportPendingUpdates`、`StateVv/OplogVv` 与 `VersionVector.Decode/Encode`；生成 C# 的 PascalCase 拼写为 `unverified — confirm first`，添加 NuGet 后先读生成源码核对，再实现 room。每个 socket 创建有界 256 的 outbound channel + 单 writer，禁止并发 SendAsync，也不丢弃 update；channel 满时 producer `await WriteAsync` 形成背压，socket 关闭/取消时取消 writer 并丢弃该 socket 的待发消息，不影响其他成员。

`%LOR` join：房间加载 `Documents.Snapshot` 后必须按 Id 升序导入 `Pending` 与全部 `DocumentUpdates` payload（顺序为 snapshot → pending → updates；Loro import 本身顺序无关，但固定顺序便于重放测试）；若 `Documents.Snapshot` 为 null 或 snapshot 无法 import，返回 500 并拒绝加入，不允许临时创建空文档。读取 `JoinRequest.version`：空 bytes 表示全新客户端，计算完整 snapshot；非空则 `VersionVector.Decode`，解码失败回 `JoinError(0x01 version_unknown)` 并附服务端 VersionVector，客户端按协议用空版本重试；成功后先发送 `JoinResponseOk(permission="write", version=StateVv.Encode(), extra=empty)`，再发送 full snapshot 或 `ExportUpdates(clientVersion)` 的 backfill；不得反过来先发 DocUpdate 再发 JoinResponseOk。update：房间内 `ImportBatch` 原始 bytes，先把批次写入 SQLite，再 Ack sender，最后把原始 updates 广播给其他成员。不要在广播前重新 export sender delta。DB 写入失败时不 Ack、不广播，关闭该房间所有 socket 1011，丢弃内存 doc 并重新从 DB 加载 snapshot/pending/updates；客户端重连后用本地 checkpoint/updates 重发，避免内存领先持久化。fragment 10 秒未收齐时丢弃该 batch 并 Ack `0x07 fragment_timeout`，不广播半包。

服务端广播时不原样转发多 update 的 `DocUpdate`，而是对 `message.updates` 逐项构造只含一个 `bytes` 的 `DocUpdate`；这样分片单位永远是一个 update，避免重组后多段语义。任一单个 `DocUpdate` 编码后的完整消息超过 262144 bytes 时不得直接发送：生成 8-byte 随机 batch id，按 **131072 bytes payload** 分片（给 room id、type、batch id、nth 等 envelope 留出余量），先发 `DocUpdateFragmentHeader(batchId, fragmentCount, totalSize)`，再按序发 `DocUpdateFragment(batchId, nth, bytes)`；full snapshot、backfill 和远端广播都走同一分片函数。客户端官方 `loro-websocket` 负责重组；服务端不把半包放进 outbound channel，发送任一 fragment 失败即关闭该 socket 并依赖重连 backfill。

`%EPH` 房间只驻内存：用 LoroCs `EphemeralStore(30_000)` apply 每条 update；join 先回 `JoinResponseOk(permission="write", version=empty, extra=empty)`，再发送当前 `EncodeAll`，随后广播原始 bytes；`EncodeAll` 超过 262144 bytes 时复用同一分片函数。不写 SQLite，房间无连接即释放。C# 具体成员大小写以 NuGet 生成绑定为唯一来源。

在 `apps/server/Persistence` 建 EF Core SQLite 表：`Documents(Id TEXT PK, Title TEXT, Kind TEXT, Snapshot BLOB NOT NULL, Pending BLOB NULL, UpdatedAt TEXT)` 与 `DocumentUpdates(Id INTEGER PK AUTOINCREMENT, DocumentId TEXT, Payload BLOB, ReceivedAt TEXT)`。初始迁移名固定 `InitialCreate`，启动时调用 `Database.Migrate()`，禁止 `EnsureCreated`。`Title` 仅是首页列表缓存，编辑标题唯一入口是 Loro 根 `title`；每个 accepted batch 的 SQLite transaction 插入 payload 并刷新 `Title=GetText("title").ToString()`、`UpdatedAt=UTC ISO`；checkpoint flush 同样同步，禁止 REST 再改标题。每 100 批或 60 秒 dirty compaction，在 room lock 内连续 `ExportSnapshot` + `ExportPendingUpdates`，同一 DB transaction 原子替换 snapshot/pending 并删除已覆盖 updates，pending 为 null 时覆盖旧值。只有 DB commit 成功后才可清理原始 updates；异常保留上一完整 checkpoint。应用 shutdown 先 flush 全部 dirty rooms。

`apps/server/Program.cs` 启用 `UseWebSockets({ KeepAliveInterval = 20s, KeepAliveTimeout = 40s, AllowedOrigins = { "http://localhost:5173", "http://127.0.0.1:5173" } })`，映射 `/ws` 全程 await 连接。REST 固定为：`GET /api/documents` 返回按 `updatedAt desc` 排序的 `{id,title,kind,updatedAt}` 列表；`POST /api/documents {kind, snapshotBase64}` 在服务端解码 snapshot、用临时 LoroDoc import 后读取根 `meta.kind/meta.schemaVersion` 和 `title`，要求 `schemaVersion===1` 且 `meta.kind===kind`，否则 400；成功后生成 GUID id、把 snapshot 和派生 title/kind 写入 `Documents` 并返回 201 `{id,title,kind,updatedAt}`；`GET /api/documents/{id}` 返回同一 DTO，不存在返回 404。id 用 GUID string，kind 仅允许三类，room id 直接等于 document id。创建竞态由这个 API 消除：创建者客户端先本地 `initializeDocument` 并 `export({mode:"snapshot"})`，POST 成功后才写本地 checkpoint 并跳转 `/d/:id`；服务端不存在“空文档等待首次 join 初始化”的状态，其他客户端首次 join 必然拿到已 seed 快照，不会重复生成固定 seed id。删除服务不在本期增加。

### 10. 联调固定开发拓扑

根 scripts 启动 `apps/server` 于 `http://localhost:5100`、Vite 于 `http://localhost:5173`；`apps/web/vite.config.ts` 的 `server.proxy` 固定为 `{ "/api": { target: "http://localhost:5100", changeOrigin: true }, "/ws": { target: "ws://localhost:5100", ws: true } }`。`loro-websocket` URL 由当前 origin 推导为 `ws(s)://host/ws`，不要硬编码 client 端口。首页创建三类文档，EditorHost 从 GET metadata 决定 renderer，Loro schema kind 与 REST kind 不一致时停止编辑并报错，不允许以另一类型覆盖初始化。

## Critical files & anchors

- `packages/core/src/schema.ts`：严格 Block union、三类 Loro schema 与 id/children 不变量。
- `packages/core/src/jsonl.ts`：每个最外层 block 一行、canonical round-trip 与 kind 校验。
- `packages/pixi-editor/src/document/FlowLayoutIndex.ts`：AVL 前缀高度和局部增删改，不允许全量 reflow。
- `packages/pixi-editor/src/presentation/CanvasSceneIndex.ts`：group world matrix、RBush 与逆矩阵命中。
- `apps/server/Collaboration/DocumentRoom.cs`：房间锁、join/update/广播与 checkpoint 一致性边界。

## Verification

从仓库根目录先执行 `pnpm install`、`pnpm exec playwright install chromium` 和 `dotnet restore apps/server`。每个阶段先跑对应窄测试，最终执行 `pnpm test`、`dotnet test apps/server.Tests`、`pnpm --filter @visionary/web build` 和 `pnpm --filter @visionary/web test:e2e`；`test:e2e` 由 Playwright 启动两个 browser context，服务端和 Vite 使用 §10 的固定端口，测试前清理 `apps/server/App_Data/visionary.db` 与浏览器 IndexedDB。测试内容必须包括：

1. **schema/并发（步骤 2、4）：** Vitest 创建两个 fork；A 在同一文本 block 的 offset 1 插入 `甲`，B 在尾部插入 `🙂`，互相 import 后纯文本与 Delta 收敛且 selection offset 不落在 surrogate 中间。presentation 的 slide block transform 与 database cell 都执行双向 update；`UndoManager` 只撤销本地编辑。IME 模拟 `compositionstart/update/end` 后只产生一次最终 replace。
2. **七视图（步骤 3、5）：** 固定三行：行 1 `{title:"Alpha", status:"Todo", start:"2026-11-01", end:"2026-11-03", progress:25}`，行 2 `{title:"Beta", status:"Done", start:"2026-11-02", end:"2026-11-05", progress:100}`，行 3 `{title:"alphabet", status:null, start:null}`。`searchText="alpha"` 必须只在 search view 返回行 1、3 且行 1 排前；status=Todo 仅返回行 1；kanban 产生 Todo/Done/No value 三组；calendar 把行 1 放在 2026-11-01；gantt 给行 1 三天跨度（start/end 均包含）并列出未排期行 3；grid/gallery/form 读取同一 cell 更新，不保留旧副本；form 的 requiredFieldIds 中字段为空时提交必须被拒绝并显示错误。
3. **协议与跨运行时（步骤 9）：** xUnit 对官方 `loro-protocol` 生成的 JoinRequest/JoinResponseOk/DocUpdate/Ack/fragment fixture 做逐字节 decode/encode 等价检查，包含最大 varUint、错误 magic、截断 LEB128、262144/262145 bytes 边界。Node fixture 用 `loro-crdt 1.19.0` 导出含富文本、Tree、MovableList 的 update，C# `LoroCs 1.18.0` import 后再 export snapshot，新的 JS doc import 后 `toJSON()` 与原值相等；反向 C#→JS 同样验证。
4. **JSONL/不变量（步骤 2）：** 用固定 seed 生成 1,000 棵深度 0–4、每棵最多 50 nodes 的三类 block tree，验证 I1–I5：重复 id（含 field/row/view 的同库重复与跨库允许）、kind 混用、非法 checked、空白行均被拒绝，`decode(encode(s))` 深度相等，二次 encode 字节相同，含 `\n` 文本仍只有一个物理 JSONL 行；对 LoroTree 尝试把祖先移动到后代必须拒绝，验证 I2。两个 peer 以不同顺序接收相同 updates 后 canonical JSONL 完全一致，证明 I6。group 内含旋转子块执行 group→**等比** resize（s=1.5）→移动→ungroup，world matrix 每项误差 ≤1e-6 且子块本地 transform 未改，证明 I7；对 group 执行非等比 resize 必须抛 `BlockCommandError("group_not_uniform")`，`flipX/flipY` 不允许置 true。
5. **创建与API（步骤 8、9）：** 并发发送两个独立 POST（不同 snapshot 标题）必须得到两个不同 id，且各自 snapshot 不互串；同一 id 只能加入已存在的 snapshot，服务端没有空文档初始化分支。构造一个 document snapshot 调 POST，返回 201 且 `GET /api/documents/{id}` 的 title/kind 与 Loro 根一致；把 snapshot 的 `meta.kind` 改成 database 后 POST 必须 400 且不落库；用返回 id 启动两个 WebSocket client，二者首个 snapshot 必须相同且不存在重复 seed id。
6. **增量性能（步骤 7）：** 构造 10,000 个 flow blocks 并完成首次 build 后，清空 spy 再修改首个 block；断言此时全量 `layoutRichText` 调用 0 次（走 `IncrementalTextLayout`）、`doc.toJSON()` 调用 0 次、新建 Container 不超过固定测试 viewport；单节点高度修改的 AVL metadata 访问数必须 `<= 3 * ceil(1.4405 * log2(N+2))`（N=10,000 时上界 60，3 覆盖旋转常量），而不是仅凭耗时判断 O(log N)。单个 10,000 字符文本 block 中部插入一个字符时，`MeasureText` 调用数必须小于“全文 grapheme 数”，且只从受影响 line 开始；字体/宽度变化才允许全 block measure 和全量 `layoutRichText`。10,000 rows 修改不参与投影的 cell 时 `projectRows` 调用 0 次，修改排序字段时仅当前 view 调用 1 次；10,000 canvas blocks 的单块移动只 reinsert 1 个 RBush entry，移动含 k 子孙的 group 只更新 k 个 world matrix，未重写子孙本地 transform。RBush 另用重复分布 fixture 记录最坏 O(N) 是允许退化边界，不宣传严格最坏 O(log N)。
7. **演示交互（步骤 6）：** component test 在指定 slide 创建 text/shape/image/group；shape 从 `(10,20,100,80,0,false,false)` 拖到 `(110,220)` 后只有 pointerup 产生一次 transform commit；resize 越过左边后 width 为正且 flipX 切换；slide 排序改变 MovableList 而非复制 block；播放 Right 从 slide 1 到 slide 2 且不修改 LoroDoc。
8. **排版与IME（步骤 2.3、4）：** 注入固定 measure，对 `A中🙂\nlong word` 断行不得拆代理对，caret offset 在 grapheme 边界，空文本有 line box；`compositionstart/update/end` 只产生一次最终 replace，composition 期间不触发 undo/快捷键；`Mod-z` 只撤销本地输入，不撤销远端变更。

最终端到端用 Playwright 启动两个独立 browser contexts 连接同一房间，执行且截图：

- 首页分别创建一个 document、database、presentation，三类页面 canvas 中均出现对应初始内容；document 输入标题、二级标题、加粗文本并插入 database block，中文 IME 组成期间不产生重复字符。
- A 修改单元格 title/status/date，B 依次切到 grid/gallery/form/gantt/kanban/search/calendar，搜索 `Alpha`、筛选 Todo、画廊 cover、看板分组、日历定位与甘特条均展示同一新值；复制两格 TSV 到相邻格，非法 number 被拒并出现提示。
- presentation 新增两页，创建文本、矩形、图片，移动/缩放/旋转并调整 z-order，刷新后 transform 保留；B 的缩略图同步，放映 Right 到第二页且远端矩形后续移动可见。
- A 断网离线编辑，B 在线编辑同一段落和同一文本 cell，恢复网络后双方文本 merge 且 peer caret 可见；重启 `dotnet run --project apps/server --urls http://localhost:5100` 后重新 join，三类文档、视图配置和 slide 均恢复。

启动命令为终端一 `dotnet run --project apps/server --urls http://localhost:5100`，终端二 `pnpm --filter @visionary/web dev --host 127.0.0.1`，访问 `http://localhost:5173`。除自动化断言外，浏览器实际检查所有可见正文、单元格、shape、slide 均来自 canvas，DOM 只有 Vue 壳、菜单和不可见输入桥。

## Assumptions & contingencies

- 默认交付单进程开发与内部协作版本，不增加登录、权限、公开分享、多节点调度和对象存储；WebSocket join payload 仍按官方协议传递，便于以后接认证，不在本期伪造安全边界。服务端只验证 snapshot 可导入以及 `meta.kind/schemaVersion`，完整 Block schema 由客户端/导出路径校验；部署在可信同源单用户环境，不面向不可信公网。
- 附件和图片只保存 http(s) 外链，不做二进制上传、权限控制、病毒扫描或 CDN 失效重试；需要认证的资源显示占位。
- 目标为桌面现代浏览器（Chromium/Safari/Firefox 当前版本），依赖 WebGL2/WebGPU 可选、`Intl.Segmenter`、IndexedDB 和 Fullscreen API；移动端、SSR、离线新建文档不在本期。
- 若 `LoroCs 1.18.0` 与 `loro-crdt 1.19.0` 的交叉导入验证失败，两端统一降到 `loro-crdt 1.18.x` 与当前 LoroCs 对应核心版本；不得自行修改二进制编码。
