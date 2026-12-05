const $ = id => document.getElementById(id);
function element(tag, text='', className='') {
  const node=document.createElement(tag);node.textContent=text;if(className)node.className=className;return node;
}
function icon(name) {
  const node=document.createElementNS('http://www.w3.org/2000/svg','svg');node.setAttribute('class','icon');node.setAttribute('aria-hidden','true');
  const use=document.createElementNS('http://www.w3.org/2000/svg','use');use.setAttribute('href',`#i-${name}`);node.append(use);return node;
}
export class WorkspaceLibrary {
  constructor({db,getCurrent,onSelect,onNew,onMove,onRename,report}) {
    Object.assign(this,{db,getCurrent,onSelect,onNew,onMove,onRename,report});
    this.projectId='all';this.query='';this.locked=false;this.epoch=0;this.editor=null;this.projectRecords=[];
    this.mobile=window.matchMedia('(max-width: 900px)');
    $('sidebar-toggle').onclick=()=>this.toggleSidebar(true);
    $('sidebar-close').onclick=()=>this.toggleSidebar(false);
    $('sidebar-backdrop').onclick=()=>this.toggleSidebar(false);
    this.mobile.addEventListener('change',()=>this.toggleSidebar(false));this.toggleSidebar(false);
    $('all-sessions').onclick=()=>this.chooseProject('all');
    $('uncategorized').onclick=()=>this.chooseProject('');
    $('new-session').onclick=()=>{if(this.locked)return;this.onNew();this.toggleSidebar(false);void this.refresh().catch(report);};
    $('new-project').onclick=()=>this.edit('project');
    $('rename-session').onclick=()=>this.edit('session',this.getCurrent());
    $('library-search').oninput=()=>{this.query=$('library-search').value;clearTimeout(this.searchTimer);this.epoch++;this.searchTimer=setTimeout(()=>void this.refresh().catch(report),160);};
    $('session-project').onchange=async()=>{
      if(this.locked)return;try{await this.onMove($('session-project').value || null);await this.refresh();}catch(e){report(e);}
    };
    for(const id of ['editor-close','editor-cancel'])$(id).onclick=()=>$('library-editor').close();
    $('editor-form').onsubmit=event=>{event.preventDefault();void this.saveEditor();};
    $('remove-project').onclick=()=>void this.deleteProject();
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape')this.toggleSidebar(false);
      if(event.key==='Tab' && !document.querySelector('dialog[open]') && this.mobile.matches && document.body.classList.contains('sidebar-open')) {
        const nodes=[...$('sidebar').querySelectorAll('button:not(:disabled),input,a[href]')].filter(n=>!n.hidden);
        const first=nodes[0],last=nodes[nodes.length-1];
        if(event.shiftKey && document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first?.focus();}
      }
    });
  }
  get draftProjectId(){return this.projectId==='all' ? null : this.projectId || null;}
  toggleSidebar(open) {
    document.body.classList.toggle('sidebar-open',open && this.mobile.matches);
    $('sidebar-backdrop').hidden=!open || !this.mobile.matches;
    $('sidebar-toggle').setAttribute('aria-expanded',String(open));
    $('workspace').inert=open && this.mobile.matches;
    $('sidebar').inert=this.mobile.matches && !open;
    if(open && this.mobile.matches)$('sidebar-close').focus();
    else if(this.mobile.matches && $('sidebar').contains(document.activeElement))$('sidebar-toggle').focus();
  }
  setLocked(locked) {
    this.locked=locked;
    for(const id of ['new-session','new-project','all-sessions','uncategorized','session-project','rename-session'])$(id).disabled=locked;
    for(const node of document.querySelectorAll('#project-list button,#history-list button'))node.disabled=locked;
  }
  chooseProject(id) {
    if(this.locked)return;this.projectId=id;
    void this.refresh().catch(this.report);
  }
  async refresh() {
    const epoch=++this.epoch;
    const [projects,all,records]=await Promise.all([this.db.projects(),this.db.sessions(),this.db.findSessions(this.query,{projectId:this.projectId})]);
    if(epoch!==this.epoch)return;
    this.projectRecords=projects.sort((a,b)=>a.created-b.created);
    if(this.projectId && this.projectId!=='all' && !projects.some(p=>p.id===this.projectId))this.projectId='all';
    $('all-count').textContent=all.length;$('uncategorized-count').textContent=all.filter(s=>!s.projectId).length;
    $('all-sessions').classList.toggle('active',this.projectId==='all');$('uncategorized').classList.toggle('active',this.projectId==='');
    const project=projects.find(p=>p.id===this.projectId);
    $('workspace-name').textContent=project?.name || (this.projectId===''?'未分类':'全部课堂');
    $('project-list').replaceChildren();
    for(const p of this.projectRecords){
      const row=element('div','','project-row');const button=element('button','','nav-item'+(this.projectId===p.id?' active':''));
      const dot=element('span','','project-dot');dot.append(icon('folder'));
      button.append(dot,element('span',p.name),element('span',String(all.filter(s=>s.projectId===p.id).length),'count'));
      button.onclick=()=>this.chooseProject(p.id);
      const edit=element('button','','icon-button');edit.setAttribute('aria-label',`管理项目 ${p.name}`);edit.append(icon('more'));edit.onclick=()=>this.edit('project',p);
      row.append(button,edit);$('project-list').append(row);
    }
    if(!projects.length)$('project-list').append(element('p','为不同课程建一个项目','library-empty'));
    const current=this.getCurrent(),selected=current?.projectId || this.draftProjectId || '';
    $('session-project').replaceChildren(new Option('未分类',''));
    for(const p of projects)$('session-project').append(new Option(p.name,p.id));
    $('session-project').value=selected;
    $('history-heading').textContent=this.query.trim()?`搜索结果 · ${records.length}`:(project?`${project.name}的课堂`:'最近课堂');
    $('history-list').replaceChildren();let lastGroup='';
    for(const record of records){
      const date=new Date(record.created),today=new Date();today.setHours(0,0,0,0);
      const age=(today.getTime()-new Date(date.getFullYear(),date.getMonth(),date.getDate()).getTime())/86400000;
      const group=age<1?'今天':age<2?'昨天':age<7?'过去 7 天':'更早';
      if(!this.query && group!==lastGroup){$('history-list').append(element('div',group,'history-group'));lastGroup=group;}
      const item=element('button','','history-item'+(record.id===current?.id?' active':''));
      if(record.id===current?.id)item.setAttribute('aria-current','true');
      item.append(element('span',record.title,'history-title'));
      const minutes=Math.floor(record.duration/60),seconds=Math.floor(record.duration%60);
      item.append(element('span',record.matchText || `${date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})} · ${minutes}:${String(seconds).padStart(2,'0')} · ${projects.find(p=>p.id===record.projectId)?.name || '未分类'}`,'history-subtitle'));
      item.onclick=async()=>{if(this.locked)return;try{await this.onSelect(record.id);this.toggleSidebar(false);await this.refresh();}catch(e){this.report(e);}};
      const row=element('div');row.setAttribute('role','listitem');row.append(item);$('history-list').append(row);
    }
    if(!records.length)$('history-list').append(element('p',this.query.trim()?'没有找到匹配记录，试试标题或原文中的词。':'这里还没有课堂，点击“新建课堂”开始。','library-empty'));
    this.setLocked(this.locked);
  }
  edit(type,record=null) {
    if(this.locked)return;this.editor={type,record};
    this.toggleSidebar(false);
    $('editor-heading').textContent=type==='session'?'重命名课堂':record?'管理项目':'新建项目';
    $('editor-name').value=record?.name || record?.title || '';$('editor-name').maxLength=type==='session'?100:60;
    $('editor-description').textContent=type==='session'?'只修改名称，原始录音和文字保留。':'按课程、研究方向或学期整理。删除项目会将课堂移回未分类，录音和文字保留。';
    $('editor-error').hidden=true;$('remove-project').hidden=type!=='project' || !record;
    $('library-editor').showModal();$('editor-name').focus();
  }
  async saveEditor() {
    if(this.locked || !this.editor)return;
    try{
      const {type,record}=this.editor,name=$('editor-name').value.trim();
      if(!name)throw new Error('请输入名称');
      if(type==='session')await this.onRename(name);
      else{
        const duplicate=(await this.db.projects()).find(p=>p.id!==record?.id && p.name.toLocaleLowerCase()===name.toLocaleLowerCase());
        if(duplicate)throw new Error('已有同名项目，请换一个名称');
        const project={...(record || {id:crypto.randomUUID(),created:Date.now()}),name};
        await this.db.saveProject(project);this.projectId=project.id;
      }
      $('library-editor').close();await this.refresh();
    }catch(e){$('editor-error').textContent=e.message;$('editor-error').hidden=false;}
  }
  async deleteProject() {
    if(this.locked || !this.editor?.record)return;
    const record=this.editor.record;
    if(!confirm(`删除项目“${record.name}”？里面的课堂将移回“未分类”，录音和文字都会保留。`))return;
    try{
      await this.db.removeProject(record.id);
      if(this.getCurrent()?.projectId===record.id)await this.onMove(null);
      if(this.projectId===record.id)this.projectId='';
      $('library-editor').close();await this.refresh();
    }catch(e){$('editor-error').textContent=e.message;$('editor-error').hidden=false;}
  }
}
