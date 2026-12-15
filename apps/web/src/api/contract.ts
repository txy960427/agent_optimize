import { manifestFields } from '@agent-optimize/shared/local-data-fields.mjs';
import type { Manifest } from '@agent-optimize/shared/local-data';

type Field = (typeof manifestFields)[number];
type Missing = Exclude<keyof Manifest, Field>;
type Extra = Exclude<Field, keyof Manifest>;
type Exact = (Missing | Extra) extends never ? true : never;
// 编译期合同断言：字段清单与 Manifest 类型不一致时，下面这行编译报错（保留守卫，仅去掉无人的 export）
const manifestFieldsMatchManifest: Exact = true;
