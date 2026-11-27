import { Cloud, HardDrive } from 'lucide-react';
import { useDataSource, type DataSource } from '../api/realData';

// 右上角数据源开关：实时内网 Langfuse ⇄ 本地 data 离线导出。
// 选择逐请求带给服务端（?source=），无需重启；切换后列表与详情自动重读。
const options: { id: DataSource; label: string; short: string; title: string }[] = [
  { id: 'live', label: '实时数据', short: '实时', title: '内网 Langfuse 实时只读查询' },
  { id: 'export', label: '本地导出', short: '本地', title: 'data 目录离线 JSON 导出' },
];
export function DataSourceSwitch() {
  const [source, setSource] = useDataSource();
  return (
    <div className="pt-source-switch" role="radiogroup" aria-label="数据来源">
      {options.map(option => (
        <button
          key={option.id}
          role="radio"
          aria-label={option.label}
          aria-checked={source === option.id}
          className={source === option.id ? 'active' : ''}
          title={option.title}
          onClick={() => setSource(option.id)}
        >
          {option.id === 'live' ? <Cloud size={13} /> : <HardDrive size={13} />}
          <span className="pt-source-label">{option.label}</span>
          <span className="pt-source-label-short">{option.short}</span>
        </button>
      ))}
    </div>
  );
}
