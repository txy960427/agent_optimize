import { Cloud, HardDrive, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiUrl } from '../api/base';
import { useDataSource, useLiveProject, type DataSource, type LiveProjectOption } from '../api/realData';

// 右上角数据源开关：实时内网 Langfuse ⇄ 本地 data 离线导出。
// 实时侧若配置了多个 Langfuse 项目，旁边的下拉框一次只看一个项目。
// 选择逐请求带给服务端（?source=&project=），无需重启；切换后列表与详情自动重读。
const options: { id: DataSource; label: string; short: string; title: string }[] = [
  { id: 'live', label: '实时数据', short: '实时', title: '内网 Langfuse 实时只读查询' },
  { id: 'export', label: '本地导出', short: '本地', title: 'data 目录离线 JSON 导出' },
];
export function DataSourceSwitch() {
  const [source, setSource] = useDataSource();
  const [project, setProject] = useLiveProject();
  const [available, setAvailable] = useState<DataSource[]>(['live', 'export']);
  const [projects, setProjects] = useState<LiveProjectOption[]>([]);
  const [defaultProject, setDefaultProject] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl('/api/local-data/sources'), { signal: controller.signal }).then(response => response.ok ? response.json() : null).then(data => {
      if (!data?.available?.length) return;
      setAvailable(data.available);
      if (!data.available.includes(source)) setSource(data.default);
      const list: LiveProjectOption[] = Array.isArray(data.projects) ? data.projects : [];
      setProjects(list);
      const fallback = typeof data.defaultProject === 'string' ? data.defaultProject : list[0]?.id ?? '';
      setDefaultProject(fallback);
      if (list.length && project && !list.some(item => item.id === project)) setProject(fallback);
    }).catch(() => {/* Existing data errors provide retry; do not fabricate source capabilities. */});
    return () => controller.abort();
  }, [source, setSource, project, setProject]);
  const selectedProject = projects.some(item => item.id === project) ? project : defaultProject;
  return (
    <div className="pt-source-bar">
      <div className="pt-source-switch" role="radiogroup" aria-label="数据来源">
        {options.map(option => (
          <button
            key={option.id}
            role="radio"
            aria-label={option.label}
            aria-checked={source === option.id}
            className={source === option.id ? 'active' : ''}
            title={available.includes(option.id) ? option.title : '当前服务未配置此数据来源'}
            disabled={!available.includes(option.id)}
            onClick={() => setSource(option.id)}
          >
            {option.id === 'live' ? <Cloud size={13} /> : <HardDrive size={13} />}
            <span className="pt-source-label">{option.label}</span>
            <span className="pt-source-label-short">{option.short}</span>
          </button>
        ))}
      </div>
      {source === 'live' && projects.length > 1 && (
        <select
          className="pt-project-switch"
          aria-label="Langfuse 项目"
          title="切换 Langfuse 项目，一次只看一个来源"
          value={selectedProject}
          onChange={event => setProject(event.target.value)}
        >
          {projects.map(item => (
            <option key={item.id} value={item.id}>{item.name || item.id}</option>
          ))}
        </select>
      )}
      <a className="pt-ai-config-entry" href="#/assist-settings" aria-current={location.hash.startsWith('#/assist-settings')?'page':undefined}><Settings2 size={13}/>AI 配置</a>
    </div>
  );
}
