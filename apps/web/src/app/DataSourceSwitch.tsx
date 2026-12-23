import { ExternalLink, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiUrl } from '../api/base';
import { loadDebugHealth } from '../api/debugConsole';
import { useDataSource, useLiveProject, type LiveProjectOption } from '../api/realData';

// 右上角数据源栏：默认实时内网 Langfuse，不再提供实时 ⇄ 本地导出切换（本地导出仅经 API ?source=export）。
// 实时侧若配置了多个 Langfuse 项目，旁边的下拉框一次只看一个项目。
// 选择逐请求带给服务端（?source=&project=），无需重启；切换后列表与详情自动重读。
export function DataSourceSwitch() {
  const [source, setSource] = useDataSource();
  const [project, setProject] = useLiveProject();
  const [projects, setProjects] = useState<LiveProjectOption[]>([]);
  const [defaultProject, setDefaultProject] = useState('');
  const [debugChatUrl, setDebugChatUrl] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl('/api/local-data/sources'), { signal: controller.signal }).then(response => response.ok ? response.json() : null).then(data => {
      if (!data?.available?.length) return;
      if (!data.available.includes(source)) setSource(data.default);
      const list: LiveProjectOption[] = Array.isArray(data.projects) ? data.projects : [];
      setProjects(list);
      const fallback = typeof data.defaultProject === 'string' ? data.defaultProject : list[0]?.id ?? '';
      setDefaultProject(fallback);
      if (list.length && project && !list.some(item => item.id === project)) setProject(fallback);
    }).catch(() => {/* Existing data errors provide retry; do not fabricate source capabilities. */});
    return () => controller.abort();
  }, [source, setSource, project, setProject]);
  // 调试台跳转：预取聊天页地址，点击时同步 window.open，避免被弹窗拦截。
  useEffect(() => {
    let cancelled = false;
    loadDebugHealth().then(health => {
      if (!cancelled && health.chatUrl) setDebugChatUrl(health.chatUrl);
    }).catch(() => {/* 连不上时留空，点按钮再兜底重试 */});
    return () => { cancelled = true; };
  }, []);
  const openDebugConsole = () => {
    const target = debugChatUrl;
    const win = window.open(target || 'about:blank', '_blank');
    if (win && !target) {
      loadDebugHealth().then(health => {
        if (health.chatUrl) win.location.href = health.chatUrl;
      }).catch(() => { win.close(); });
    }
  };
  const selectedProject = projects.some(item => item.id === project) ? project : defaultProject;
  return (
    <div className="pt-source-bar">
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
      <button type="button" className="pt-debug-entry" onClick={openDebugConsole} title="在新标签页打开调试台聊天页">
        <ExternalLink size={13} />
        打开调试台
      </button>
      <a className="pt-ai-config-entry" href="#/assist-settings" aria-current={location.hash.startsWith('#/assist-settings')?'page':undefined}><Settings2 size={13}/>AI 配置</a>
    </div>
  );
}
