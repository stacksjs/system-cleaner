(function() {
  if (window.__diskPanelInit) return;
  window.__diskPanelInit = true;

  // Mid-tone, evenly spaced hues. The old palette was pastel to begin with
  // and each ring lightened it further, so the outer rings washed out to
  // near-white and neighbouring folders were hard to tell apart.
  var PAL = ['#4F86E8','#2BB3A3','#EE9B3A','#E25D5D','#8E6BD8','#3FAE72','#E57FA8','#3BA7D3','#C9A12A','#6E7FE6','#E0743B','#4DB89A','#B46CD9','#D2587F','#62A845','#2F93C9','#E2AE43','#7F6FC2','#DB6670','#3C9E9E'];
  var CFG = { centerR: 60, maxR: 280, maxDepth: 4, padAngle: 0.004, minAngle: 0.005, maxSegs: 400 };

  function fmtBytes(b) { return window.formatSize(b); }
  function lighten(hex, amt) {
    var r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);
    r=Math.min(255,Math.round(r+(255-r)*amt));g=Math.min(255,Math.round(g+(255-g)*amt));b=Math.min(255,Math.round(b+(255-b)*amt));
    return '#'+r.toString(16).padStart(2,'0')+g.toString(16).padStart(2,'0')+b.toString(16).padStart(2,'0');
  }
  function arcPath(sa,ea,ir,or2) {
    var a=sa+CFG.padAngle/2,b=ea-CFG.padAngle/2;if(b-a<0.001)return '';
    var la=(b-a>Math.PI)?1:0,sx=Math.sin(a),sy=-Math.cos(a),ex=Math.sin(b),ey=-Math.cos(b);
    return 'M '+(sx*or2).toFixed(2)+' '+(sy*or2).toFixed(2)+' A '+or2+' '+or2+' 0 '+la+' 1 '+(ex*or2).toFixed(2)+' '+(ey*or2).toFixed(2)+' L '+(ex*ir).toFixed(2)+' '+(ey*ir).toFixed(2)+' A '+ir+' '+ir+' 0 '+la+' 0 '+(sx*ir).toFixed(2)+' '+(sy*ir).toFixed(2)+' Z';
  }
  function computeLayout(node, maxD) {
    var rw = (CFG.maxR - CFG.centerR) / maxD;
    function go(nd, sa, ea, depth) {
      nd._d=depth;nd._sa=sa;nd._ea=ea;
      if(depth>0){nd._ir=CFG.centerR+(depth-1)*rw;nd._or=CFG.centerR+depth*rw;}
      if(nd.c&&nd.c.length&&depth<maxD){var cur=sa,span=ea-sa;for(var i=0;i<nd.c.length;i++){if(nd.s<=0)continue;var cs=(nd.c[i].s/nd.s)*span;go(nd.c[i],cur,cur+cs,depth+1);cur+=cs;}}
    }
    go(node,0,2*Math.PI,0);
  }
  function flatten(node,arr,ci){
    if(node._d===undefined||arr.length>=CFG.maxSegs)return;
    if(node._d===0){if(node.c)for(var i=0;i<node.c.length;i++)flatten(node.c[i],arr,i);return;}
    if(node._ea-node._sa<CFG.minAngle)return;
    var col=lighten(PAL[(node._colorIdx === undefined ? ci : node._colorIdx)%PAL.length],Math.max(0,(node._d-1)*0.13));
    var d=arcPath(node._sa,node._ea,node._ir,node._or);if(!d)return;
    arr.push({idx:arr.length,d:d,color:col,name:node.n,fullPath:node.p||'',size:node.s,formattedSize:fmtBytes(node.s),depth:node._d,aggregate:!!node.aggregate,isDir:node.d!==false,childCount:node.c?node.c.length:0,percent:'0',colorIdx:ci,_node:node});
    if(node.c && node._d < CFG.maxDepth)for(var j=0;j<node.c.length;j++)flatten(node.c[j],arr,ci);
  }
  function normalize(node) {
    var result = { aggregate: !!node.aggregate, n: node.name || node.n, s: node.sizeBytes || node.s || 0, p: node.path || node.p || '', m: node.modifiedAt || null, d: node.isDirectory !== undefined ? node.isDirectory : (node.d !== false) };
    result.c = (node.children || node.c || []).map(normalize);
    return result;
  }
  function findTreePath(node, path) {
    if (node.p === path) return node;
    for (var i = 0; i < node.c.length; i++) { var hit = findTreePath(node.c[i], path); if (hit) return hit; }
    return null;
  }
  function findAncestorChain(root, target) {
    if (!root || !target) return null;
    if (root === target || (root.p && root.p === target.p)) return [root];
    var children = root.c || [];
    for (var i = 0; i < children.length; i++) {
      var sub = findAncestorChain(children[i], target);
      if (sub) return [root].concat(sub);
    }
    return null;
  }
  function pruneTree(node, targets) {
    let removedBytes = 0;
    node.c = node.c.filter(child => {
      if (child.aggregate) return true;
      if (targets.has(child.p)) {
        removedBytes += child.s;
        return false;
      }
      removedBytes += pruneTree(child, targets);
      return true;
    });
    if (removedBytes) {
      node.s = Math.max(0, node.s - removedBytes);
      node.c.sort((a, b) => b.s - a.s);
    }
    return removedBytes;
  }

  function redrawTree(root) {
    if (!document.querySelector('.disk-layout')) return;
    const focused = currentRoot && findTreePath(root, currentRoot.p);
    viewStack = viewStack.map(node => findTreePath(root, node.p)).filter(Boolean);
    const next = focused || viewStack.pop() || root;
    patchDiskScope({ hasResults: root.s > 0 });
    bindSvgEvents();
    renderSegments(next);
  }

  function removePaths(paths) {
    if (!paths.length || !tree) return;
    pruneTree(tree, new Set(paths));
    redrawTree(tree);
  }

  var segs = [];
  var tree = null;
  var viewStack = [];
  var currentRoot = null;
  var branchColors = new Map();
  function assignColors(node, inherited) {
    if (inherited !== undefined) node._colorIdx = inherited;
    (node.c || []).forEach(function(child) {
      var key = JSON.stringify([child.p, !!child.aggregate]);
      if (inherited === undefined && !branchColors.has(key)) branchColors.set(key, branchColors.size % PAL.length);
      assignColors(child, inherited === undefined ? branchColors.get(key) : inherited);
    });
  }

  window.__diskExecQueue = window.__diskExecQueue || [];
  window.__diskTopItems = [];
  window.__diskHovered = null;
  window.__diskScanInfo = null;

  function getDiskScopeEl() {
    var layout = document.querySelector('.disk-layout');
    if (!layout) return null;
    if (layout.hasAttribute('data-stx-scope')) return layout;
    return layout.closest('[data-stx-scope]');
  }

  function getDiskScope() {
    var el = getDiskScopeEl();
    if (!el) return null;
    var id = el.getAttribute('data-stx-scope');
    if (window.stx && window.stx._scopes && id && window.stx._scopes[id]) return window.stx._scopes[id];
    return el.__stx_scope || null;
  }

  function readDiskState(name) {
    const value = getDiskScope()?.[name];
    return typeof value === 'function' ? value() : value;
  }

  function flushDiskExecQueue() {
    var el = getDiskScopeEl();
    if (!el || !el.__stx_execute) return;
    while (window.__diskExecQueue.length) el.__stx_execute(window.__diskExecQueue.shift());
  }

  function diskExec(stmt) {
    var el = getDiskScopeEl();
    if (el && el.__stx_execute) {
      flushDiskExecQueue();
      el.__stx_execute(stmt);
      return;
    }
    window.__diskExecQueue.push(stmt);
  }

  function patchDiskScope(fields) {
    if (!getDiskScopeEl()) return false;
    if (Object.prototype.hasOwnProperty.call(fields, 'scanState')) window.__diskLiveScanning = fields.scanState === 'scanning';
    // Any state change that is not an error clears the last one, so a retry
    // does not run underneath a stale message.
    if (Object.prototype.hasOwnProperty.call(fields, 'scanState') && fields.scanState !== 'error')
      fields.scanError = '';
    if (Object.prototype.hasOwnProperty.call(fields, 'scanState') && fields.scanState !== 'scanning') {
      fields.scanProgress = '';
      fields.scanProgressPath = '';
      fields.scanStalled = false;
    }

    var parts = [];
    for (var key in fields) {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) continue;
      var v = fields[key];
      if (key === 'topItems' || key === 'scanInfo' || key === 'hovered' || key === 'preview' || key === 'suggestions' || key === 'protectedPaths') {
        window['__diskPatch_' + key] = v;
        parts.push(key + ' = window.__diskPatch_' + key);
      } else if (typeof v === 'string') {
        parts.push(key + ' = ' + JSON.stringify(v));
      } else if (v === null) {
        parts.push(key + ' = null');
      } else {
        parts.push(key + ' = ' + JSON.stringify(v));
      }
    }
    if (parts.length) diskExec(parts.join('; '));
    return !!getDiskScopeEl() && !!getDiskScopeEl().__stx_execute;
  }

  function renderSegments(root) {
    currentRoot = root;
    // Coloured from the folder on show, so an opened folder's contents get
    // a hue each instead of all inheriting the one their parent had. Keys are
    // paths, so the top level keeps its colours when you come back up.
    assignColors(root);
    computeLayout(root, CFG.maxDepth);
    var ns = []; flatten(root, ns, 0);
    var rs = root.s;
    for (var i = 0; i < ns.length; i++) ns[i].percent = rs > 0 ? ((ns[i].size / rs) * 100).toFixed(1) : '0';
    segs = ns;

    var segGroup = document.getElementById('segments-group');
    if (segGroup) {
      window.renderDiskChart(segGroup, segs.map(function(segment) {
        return { key: JSON.stringify([segment.fullPath, segment.aggregate]), idx: segment.idx,
          start: segment._node._sa, end: segment._node._ea, inner: segment._node._ir, outer: segment._node._or,
          color: segment.color, label: segment.name + ' — ' + segment.formattedSize + ' (' + segment.percent + '%)' };
      }));
    }
    var cb = document.getElementById('center-back');
    if (cb) cb.style.opacity = viewStack.length > 0 ? '0.6' : '0';

    repin();

    var top = segs.filter(function(s){ return s.depth === 1; })
                  .sort(function(a,b){ return b.size - a.size; })
                  .slice(0, 100);
    var maxS = top.length > 0 ? top[0].size : 1;
    window.__diskTopItems = top.map(function(t){
      return {
        idx: t.idx, color: t.color, name: t.name,
        formattedSize: t.formattedSize, size: t.size,
        fullPath: t.fullPath, isDir: t.isDir, depth: t.depth,
        childCount: t.childCount, percent: t.percent,
        barPct: Math.max(3, Math.round((t.size / maxS) * 100)),
      };
    });
    var label = fmtBytes(root.s);
    // The trail from the scan root to the folder on show, for the
    // breadcrumb above the chart.
    var crumbs = viewStack.concat([root]).map(function(node, level, all) {
      return { level: level, name: node.n, last: level === all.length - 1 };
    });
    patchDiskScope({
      crumbs: crumbs,
      topItems: window.__diskTopItems,
      defaultSize: label,
      defaultName: root.n,
      rootName: root.n,
      // The sidebar heading is "Home: chris" at the scan root and "Folder:
      // Code" once you drill in — it read "Home: Code" before, which is not a
      // place that exists.
      drilled: viewStack.length > 0,
      scanTotalLabel: label,
      hovered: window.__diskHovered,
    });
  }

  function bindSvgEvents() {
    var diskLayout = document.querySelector('.disk-layout');
    if (!diskLayout || diskLayout.__diskBound) return;
    diskLayout.__diskBound = true;
    diskLayout.addEventListener('mouseover', function(e) {
      var seg = e.target.closest('.segment');
      if (seg) {
        var idx = parseInt(seg.getAttribute('data-idx'));
        var s = segs[idx];
        if (s) patchDiskScope({ preview: s });
      }
    });
    // Pointing only changes the reading in the middle of the chart.
    //
    // The inspector used to follow the pointer too, and its buttons sit on the
    // far side of the window: the trip to Move to Trash crosses other rings,
    // so the button could name one folder when you set off and another when
    // you arrived. What it acts on now changes only on a click.
    diskLayout.addEventListener('mouseleave', function() { patchDiskScope({ preview: null }); });
    // Right-click acts on whatever is under the pointer, the way a Finder
    // window does — not on whatever happened to be selected last.
    diskLayout.addEventListener('contextmenu', function(e) {
      var seg = e.target.closest('.segment');
      if (!seg) return;
      e.preventDefault();
      var s = segs[parseInt(seg.getAttribute('data-idx'))];
      if (s) openSegmentMenu(s, e.clientX, e.clientY);
    });
    diskLayout.addEventListener('click', function(e) {
      var seg = e.target.closest('.segment');
      if (seg) {
        var idx = parseInt(seg.getAttribute('data-idx'));
        activate(segs[idx]);
      }
      if (e.target.closest('.center-bg')) {
        if (viewStack.length > 0) renderSegments(viewStack.pop());
      }
    });
  }

  function applyScanResult(data, cached) {
    tree = normalize(data.tree);
    if (pendingRemovals.size) pruneTree(tree, new Set(pendingRemovals.keys()));
    window.__diskTree = tree;
    window.__diskScanInfo = {
      folderCount: data.folderCount,
      fileCount: data.fileCount,
      scanTime: data.scanTime,
      truncated: !!data.truncated,
      // How much of the picture is missing, and for which of the two reasons.
      // "Partial" on its own tells nobody whether to trust the number.
      unmeasured: data.unmeasured || 0,
      unreadable: data.unreadable || 0,
      cached: !!cached,
    };
    patchDiskScope({
      scanInfo: window.__diskScanInfo,
      scanState: data.cancelled ? 'cancelled' : 'done',
      hasResults: tree.s > 0,
    });
    redrawTree(tree);
    flushDiskExecQueue();
  }

  function fmtCount(n) {
    return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
  }

  function shortenPath(p) {
    if (!p) return '';
    var home = p.indexOf('/Users/');
    var rel = home === 0 ? '~' + p.slice(p.indexOf('/', 7)) : p;
    // Keep the tail: the leading directories are the same for every update,
    // so the end of the path is the part that shows movement.
    return rel.length > 46 ? '…' + rel.slice(-45) : rel;
  }

  // A scan runs for tens of seconds. Polling for its progress is what turns a
  // motionless spinner into something a person can tell is alive — and what
  // makes a slow scan tolerable rather than suspicious.
  // Turn one progress payload into the fields the panel renders. Split out of
  // the poll so a caller that already holds a payload — the rejoin path fetched
  // one to decide whether a scan was running at all — can show it immediately
  // instead of discarding it and waiting for the next tick.
  var lastProgressKey = '';
  var lastProgressAt = 0;

  function applyProgress(d, keepPrevious) {
    if (!d || !d.scanning || d.kind !== 'tree') return;
    var progressKey = (d.scanned || 0) + ':' + (d.measuredBytes || 0) + ':' + (d.path || '');
    var now = Date.now();
    if (progressKey !== lastProgressKey) {
      lastProgressKey = progressKey;
      lastProgressAt = now;
    }
    var stalled = (d.scanned === 0 && d.elapsedMs >= 8000) || (lastProgressAt > 0 && now - lastProgressAt >= 15000);
    var fields = {
      scanProgress: fmtCount(d.scanned) + ' items · ' + Math.round(d.elapsedMs / 1000) + 's',
      scanProgressPath: shortenPath(d.path),
      scanProgressFullPath: d.path || '',
      // A walk that has counted nothing after several seconds is not slow, it
      // is stopped — parked in a syscall macOS will not return from until
      // someone answers a permission prompt. Saying so beats counting seconds
      // up to a timeout the user cannot interpret.
      scanStalled: stalled,
    };
    // The headline climbs while the scan runs. Every byte in it has been
    // measured exactly, so it is the answer so far rather than an estimate —
    // and watching it pass the number the old scanner used to stop at is the
    // clearest possible statement that the scan is still doing something.
    if (!keepPrevious && d.measuredBytes > 0) fields.scanTotalLabel = fmtBytes(d.measuredBytes) + ' so far';
    if (!keepPrevious && d.snapshot && d.snapshot.tree && d.snapshot.tree.sizeBytes > 0) {
      tree = normalize(d.snapshot.tree);
      if (pendingRemovals.size) pruneTree(tree, new Set(pendingRemovals.keys()));
      window.__diskTree = tree;
      redrawTree(tree);
      fields.scanTotalLabel = fmtBytes(tree.s) + ' so far';
    }
    patchDiskScope(fields);
  }

  let attachedScan;
  let mountedPanel;
  let renderedScanId;
  let renderedResult;
  let renderedStatus;
  let scanParameters = {};
  let lastChange = 0;
  let lastRefresh = 0;
  let dismissedRevision = 0;
  let polling = false;
  let changeTimer;
  let changesPending = false;
  let cleanupBusy = false;
  let historyRequest = 0;
  let suggestionsRequest = 0;
  let suggestionsPending = false;
  let lastSuggestions = 0;
  const pendingRemovals = new Map();
  const REFRESH_INTERVAL = 30_000;
  const CHANGE_POLL_INTERVAL = 2500;

  async function diskPost(endpoint, body = {}) {
    const response = await fetch('/api/' + endpoint, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    let result = null;
    try { result = await response.json(); }
    catch {}
    if (!response.ok || !result || !result.success) throw new Error((result && result.error) || 'Request failed (' + response.status + ')');
    return result;
  }

  async function refreshVolume(force = false) {
    const owner = mountedPanel;
    try {
      const info = await diskPost('system-disk-info' + (force ? '?refresh=1' : ''));
      if (owner !== mountedPanel || !owner?.isConnected) return;
      patchDiskScope({ volumeTotal: info.fDiskTotal, volumeUsed: info.fDiskUsed, volumeFree: info.fDiskFree, volumePct: info.diskPct });
    } catch {}
  }

  function renderSession(session) {
    if (!mountedPanel?.isConnected) return;
    const active = ['queued', 'running', 'cancelling'].includes(session.status);
    const background = session.parameters.backgroundRefresh && !!tree;
    const result = session.result;
    const newSession = session.id !== renderedScanId;
    const previousStatus = renderedStatus;
    renderedStatus = session.status;
    if (newSession) {
      renderedScanId = session.id;
      renderedResult = null;
      lastProgressKey = '';
      lastProgressAt = Date.now();
      if (!background) {
        tree = null;
        viewStack = [];
        currentRoot = null;
        window.__diskHovered = null;
        branchColors.clear();
        patchDiskScope({ hasResults: false, topItems: [], hovered: null, preview: null, scanInfo: null, scanTotalLabel: 'Measuring…' });
      }
    }
    if (session.id) {
      scanParameters = session.parameters;
      patchDiskScope({ scanTargetPath: typeof session.parameters.path === 'string' ? session.parameters.path : '' });
    }
    const elapsed = Math.max(0, (session.finishedAt || Date.now()) - (session.startedAt || Date.now()));
    const rawScanError = result?.error || '';
    const formattedScanError = rawScanError && typeof window.formatReadableError === 'function'
      ? window.formatReadableError(rawScanError, 'Disk scan could not finish. Try again or notify BugHQ.')
      : { readable: rawScanError, technical: rawScanError };
    patchDiskScope({
      scanId: session.id, scanStatus: session.status, cancelling: session.status === 'cancelling',
      scanState: active ? 'scanning' : session.status === 'cancelled' ? 'cancelled' : session.status === 'failed' && !background ? 'error' : 'done',
      scanError: formattedScanError.readable || '',
      scanErrorTechnical: formattedScanError.technical || '',
      backgroundRefresh: !!background,
    });
    if (session.status === 'failed' && !background && rawScanError && window.__diskLastReportedErrorId !== session.id) {
      window.__diskLastReportedErrorId = session.id;
      if (typeof window.nativeNotify === 'function')
        void window.nativeNotify(rawScanError, { type: 'error', title: 'Disk scan failed', subtitle: 'Disk Usage' });
    }
    if (active) {
      applyProgress({ ...session.progress, kind: 'tree', scanning: true, elapsedMs: elapsed }, background);
      if (session.status === 'queued') patchDiskScope({ scanProgress: 'Queued behind another scan' });
      if (session.status === 'cancelling') patchDiskScope({ scanProgress: 'Cancelling…' });
    }
    else if (renderedResult !== session.id && result?.tree) {
      renderedResult = session.id;
      for (const [target, revision] of pendingRemovals)
        if (revision <= session.parameters.diskRevision) pendingRemovals.delete(target);
      if (!background || session.status === 'completed') {
        applyScanResult(result, newSession);
        void refreshVolume(true);
        if (readDiskState('diskView') === 'cleanup') void loadSuggestions();
      }
    }
    if (!active && (newSession || previousStatus !== session.status)) {
      if (session.status === 'cancelled') {
        dismissedRevision = lastChange;
        changesPending = false;
      }
      if (background && session.status === 'failed')
        patchDiskScope({ liveMessage: 'Automatic refresh failed. Use Scan again to retry.' });
      if (session.status === 'completed')
        patchDiskScope({ liveMessage: '' });
      patchDiskScope({ scanProgress: fmtCount(session.progress.scanned) + ' items · ' + Math.round(elapsed / 1000) + 's',
        scanProgressPath: shortenPath(session.progress.path) });
    }
  }

  async function pollChanges() {
    if (!mountedPanel?.isConnected || document.hidden || polling) return;
    const owner = mountedPanel;
    polling = true;
    try {
      const data = await diskPost('disk-changes', { since: lastChange });
      if (owner !== mountedPanel || !owner.isConnected) return;
      if (data.revision !== lastChange) {
        lastChange = data.revision;
        if (data.removed.length) {
          for (const target of data.removed) pendingRemovals.set(target, data.revision);
          removePaths(data.removed);
        }
        void refreshVolume(true);
        if (readDiskState('diskView') === 'cleanup' && !cleanupBusy) void loadSuggestions();
        if (readDiskState('diskView') === 'history' && !cleanupBusy) void loadHistory();
      }
      const stale = lastChange > Math.max(dismissedRevision, scanParameters.diskRevision ?? lastChange) || changesPending;
      if (!tree || !stale || cleanupBusy || window.__diskLiveScanning) return;
      patchDiskScope({ liveMessage: 'Disk changes detected. Refreshing shortly…' });
      if (Date.now() - lastRefresh >= REFRESH_INTERVAL) void scanDisk(true);
    } catch {}
    finally { polling = false; }
  }

  function detachPanel() {
    closeSegmentMenu();
    if (attachedScan) attachedScan();
    attachedScan = null;
    mountedPanel = null;
    clearInterval(changeTimer);
  }

  async function refreshProtectedPaths() {
    const owner = mountedPanel;
    try {
      const data = await diskPost('protected-paths');
      if (owner !== mountedPanel || !owner?.isConnected) return;
      const list = Array.isArray(data.paths) ? data.paths.map(item => item.path).filter(Boolean) : [];
      patchDiskScope({ protectedPaths: list });
    } catch {}
  }

  function diskPanelMount() {
    const panel = document.querySelector('.disk-layout');
    if (!panel || !panel.__stx_execute || mountedPanel === panel) return;
    detachPanel();
    mountedPanel = panel;
    flushDiskExecQueue();
    bindSvgEvents();
    renderedResult = null;
    attachedScan = window.scanSessions.subscribe('tree', renderSession);
    patchDiskScope({ cleanupBusy });
    void refreshVolume();
    void refreshProtectedPaths();
    void pollChanges();
    changeTimer = setInterval(() => {
      void pollChanges();
      if (!document.hidden && readDiskState('diskView') === 'cleanup' && !cleanupBusy && Date.now() - lastSuggestions >= REFRESH_INTERVAL)
        void loadSuggestions();
    }, CHANGE_POLL_INTERVAL);
  }
  window.addEventListener('stx:navigate', () => {
    if (!mountedPanel?.isConnected) detachPanel();
  });
  window.addEventListener('focus', pollChanges);
  document.addEventListener('visibilitychange', pollChanges);
  window.diskPanelMount = diskPanelMount;

  async function scanDisk(backgroundRefresh) {
    if (window.__diskLiveScanning || cleanupBusy) return;
    const { path, maxDepth } = scanParameters;
    changesPending = false;
    lastRefresh = Date.now();
    try {
      await window.scanSessions.start('tree', { path, maxDepth, backgroundRefresh });
    } catch (error) {
      if (!backgroundRefresh) window.nativeAlert('Could not start scan', error.message);
    }
  }

  window.startDiskScan = () => scanDisk(false);
  window.chooseDiskFolder = async function() {
    if (window.__diskLiveScanning || cleanupBusy) return;
    if (typeof window.nativeChooseFolder !== 'function') return;
    var picked = await window.nativeChooseFolder('Choose a folder or volume to scan');
    if (!picked) return;
    scanParameters = Object.assign({}, scanParameters, { path: picked });
    patchDiskScope({ scanTargetPath: picked });
    await scanDisk(false);
  };
  window.resetDiskFolder = async function() {
    if (window.__diskLiveScanning || cleanupBusy) return;
    scanParameters = Object.assign({}, scanParameters, { path: '' });
    patchDiskScope({ scanTargetPath: '' });
    await scanDisk(false);
  };
  window.cancelDiskScan = function() {
    window.scanSessions.cancel('tree').catch(function(error) { window.nativeAlert('Could not cancel scan', error.message); });
  };

  // ── Context menu ────────────────────────────────────────────────
  // Built rather than borrowed: the window has no native menu to hang this off,
  // so it imitates one — same metrics, same dismissal rules, same keyboard
  // behaviour. Anything less reads as a web page pretending to be an app.
  var menuEl = null;
  var pendingMenuTarget = null;

  // Craft context menus use their own action channel, separate from menubars.
  // Replace the listener on SPA remount so it never holds a previous page's target.
  if (window._diskMenuAction) window.removeEventListener('craft:contextmenu:action', window._diskMenuAction);
  window._diskMenuAction = function(e) {
    var id = e && e.detail && e.detail.id;
    var s = pendingMenuTarget;
    if (!id || !s || e.detail.targetId !== s.fullPath) return;
    pendingMenuTarget = null;
    if (id === 'sc.ql' && typeof window.quickLookPath === 'function') window.quickLookPath(s.fullPath);
    else if (id === 'sc.reveal') window.diskRevealInFinder(s.fullPath);
    else if (id === 'sc.open' && typeof window.openNativePath === 'function') window.openNativePath(s.fullPath);
    else if (id === 'sc.copy') window.diskCopyPath(s.fullPath);
    else if (id === 'sc.protect') window.diskToggleProtect(s.fullPath, s.name);
    else if (id === 'sc.drill') drillInto(s);
    else if (id === 'sc.trash' && !window.__diskLiveScanning) window.diskDeletePath(s.fullPath, s.name, s.size, 'trash');
    else if (id === 'sc.delete' && !window.__diskLiveScanning) window.diskDeletePath(s.fullPath, s.name, s.size, 'permanent');
  };
  window.addEventListener('craft:contextmenu:action', window._diskMenuAction);

  // What the inspector shows and its buttons act on. The folder it was picked
  // from is recorded with it, because clicking a folder also opens it and the
  // view it was a share of is no longer the one on screen.
  function pin(s) {
    var isRoot = !!(s && currentRoot && s.fullPath === currentRoot.p);
    window.__diskHovered = s
      ? Object.assign({}, s, {
          within: isRoot ? s.within : currentRoot.n,
          withinSize: isRoot ? s.withinSize : fmtBytes(currentRoot.s),
          openable: !isRoot && !!s.isDir && s.childCount > 0,
        })
      : null;
    return window.__diskHovered;
  }

  function repin() {
    var held = window.__diskHovered;
    if (!held) return null;
    var match = segs.find(function(s) { return s.fullPath === held.fullPath && s.aggregate === held.aggregate; });
    if (match) return pin(match);
    if (currentRoot && currentRoot.p === held.fullPath)
      return pin(Object.assign({}, held, { size: currentRoot.s, formattedSize: fmtBytes(currentRoot.s), childCount: currentRoot.c.length }));
    window.__diskHovered = null;
    return null;
  }

  // A click picks the item, and opens it when it is a folder with contents.
  function activate(s) {
    if (!s) return;
    patchDiskScope({ hovered: pin(s), preview: null });
    drillInto(s);
  }

  function drillInto(s) {
    if (!s || !s.isDir || !s._node || !s._node.c || !s._node.c.length) return;
    var chain = findAncestorChain(currentRoot, s._node);
    if (chain && chain.length > 1) {
      for (var i = 0; i < chain.length - 1; i++) viewStack.push(chain[i]);
    } else if (currentRoot) {
      viewStack.push(currentRoot);
    }
    patchDiskScope({ sidebarFilter: '' });
    renderSegments(s._node);
  }

  // Open a folder from the inspector or the Largest items list, by the
  // segment index both of them carry.
  window.diskOpen = function(idx) { activate(segs[idx]); };

  // Preview a segment from the Largest items list, in the middle of the chart.
  window.diskHover = function(idx) {
    if (segs[idx]) patchDiskScope({ preview: segs[idx] });
  };

  // Go back up to a breadcrumb: level 0 is the scan root.
  window.diskUpTo = function(level) {
    if (level < 0 || level >= viewStack.length) return;
    var target = viewStack[level];
    viewStack = viewStack.slice(0, level);
    patchDiskScope({ sidebarFilter: '' });
    renderSegments(target);
  };

  window.diskUpOne = function() {
    if (viewStack.length > 0) window.diskUpTo(viewStack.length - 1);
  };

  // Escape / Backspace / Cmd+ArrowUp goes up one folder, Space previews the
  // selected item in Quick Look, and Cmd+Backspace moves it to Trash.
  if (window._diskKey) window.removeEventListener('keydown', window._diskKey);
  window._diskKey = function(e) {
    if (e.defaultPrevented || menuEl || !document.querySelector('.disk-layout')) return;
    if (readDiskState('diskView') !== 'storage') return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    var wantsUp = e.key === 'Escape'
      || (e.key === 'Backspace' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey)
      || (e.key === 'ArrowUp' && (e.metaKey || e.altKey));
    if (wantsUp && viewStack.length) {
      e.preventDefault();
      window.diskUpOne();
      return;
    }
    var hovered = window.__diskHovered;
    if (!hovered || hovered.aggregate || !hovered.fullPath) return;
    if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey && tag !== 'BUTTON' && tag !== 'A') {
      if (typeof window.quickLookPath === 'function' && window.quickLookPath(hovered.fullPath, 0, true))
        e.preventDefault();
      return;
    }
    if (e.key === 'Backspace' && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && !window.__diskLiveScanning) {
      var protectedList = readDiskState('protectedPaths') || [];
      if (protectedList.includes(hovered.fullPath)) return;
      e.preventDefault();
      window.diskDeletePath(hovered.fullPath, hovered.name, hovered.size, 'trash');
    }
  };
  window.addEventListener('keydown', window._diskKey);

  function closeSegmentMenu() {
    if (!menuEl) return;
    menuEl.remove();
    menuEl = null;
    document.removeEventListener('mousedown', onMenuOutside, true);
    document.removeEventListener('keydown', onMenuKey, true);
    window.removeEventListener('blur', closeSegmentMenu);
    window.removeEventListener('resize', closeSegmentMenu);
    document.removeEventListener('scroll', closeSegmentMenu, true);
  }

  function onMenuOutside(e) {
    if (menuEl && !menuEl.contains(e.target)) closeSegmentMenu();
  }

  function onMenuKey(e) {
    if (!menuEl) return;
    if (e.key === 'Escape') { e.preventDefault(); closeSegmentMenu(); return; }

    var items = Array.prototype.slice.call(menuEl.querySelectorAll('.ctx-item:not([disabled])'));
    if (!items.length) return;
    var at = items.indexOf(document.activeElement);

    if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); items[at].click(); }
  }

  // Native when the window can open one, the styled fallback otherwise.
  // `@stacksjs/desktop`'s contextMenu.show() reports which happened, so this
  // never has to guess — and a browser tab still gets a working right-click.
  function openSegmentMenu(s, x, y) {
    closeSegmentMenu();
    if (s.aggregate) return;

    var isProtected = (readDiskState('protectedPaths') || []).includes(s.fullPath);
    var canRemove = !window.__diskLiveScanning && !isProtected;
    var native = window.craft && window.craft.nativeUI;
    if (native && typeof native.showContextMenu === 'function') {
      pendingMenuTarget = s;
      // No accelerators: nothing here is bound to a key, and an accelerator the
      // app does not honour is a promise it breaks. `cmd+delete` also rendered
      // as ⌘D, which means something else entirely.
      var items = [
        { id: 'sc.ql', title: 'Quick Look', icon: 'eye' },
        { id: 'sc.reveal', title: 'Reveal in Finder', icon: 'folder' },
        { id: 'sc.open', title: 'Open', icon: 'arrow.up.forward.app' },
        { id: 'sc.copy', title: 'Copy Path', icon: 'doc.on.doc' },
        { id: 'sc.protect', title: isProtected ? 'Remove Protection' : 'Protect', icon: isProtected ? 'lock.open' : 'lock' },
      ];
      if (s.isDir && s.childCount)
        items.push({ id: 'sc.sep1', title: '', type: 'separator' }, { id: 'sc.drill', title: 'Open in Chart', icon: 'chart.pie' });
      items.push(
        { id: 'sc.sep2', title: '', type: 'separator' },
        { id: 'sc.trash', title: isProtected ? 'Protected (Unprotect to Trash)' : 'Move to Trash…', icon: 'trash', enabled: canRemove },
        { id: 'sc.delete', title: 'Delete Permanently…', icon: 'xmark.circle', enabled: canRemove },
      );

      try {
        native.showContextMenu({ targetId: s.fullPath, targetType: 'general', x: Math.round(x), y: Math.round(y), items: items });
        return;
      }
      catch (_) {
        // Fall through to the DOM menu below.
        pendingMenuTarget = null;
      }
    }

    menuEl = document.createElement('div');
    menuEl.className = 'ctx-menu';
    menuEl.setAttribute('role', 'menu');

    var header = document.createElement('div');
    header.className = 'ctx-header';
    header.textContent = s.name;
    menuEl.appendChild(header);

    function addItem(label, danger, onPick, disabled) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ctx-item' + (danger ? ' is-danger' : '');
      b.setAttribute('role', 'menuitem');
      b.textContent = label;
      if (disabled) b.disabled = true;
      b.addEventListener('click', function() { if (disabled) return; closeSegmentMenu(); onPick(); });
      menuEl.appendChild(b);
      return b;
    }

    function addSeparator() {
      var sep = document.createElement('div');
      sep.className = 'ctx-sep';
      menuEl.appendChild(sep);
    }

    addItem('Quick Look', false, function() { window.diskQuickLook(s.fullPath); });
    addItem('Reveal in Finder', false, function() { window.diskRevealInFinder(s.fullPath); });
    addItem('Open', false, function() { window.diskOpenExternal(s.fullPath); });
    addItem('Copy Path', false, function() { window.diskCopyPath(s.fullPath); });
    addItem(isProtected ? 'Remove Protection' : 'Protect', false, function() { window.diskToggleProtect(s.fullPath, s.name); });

    if (s.isDir && s.childCount) {
      addSeparator();
      addItem('Open in Chart', false, function() { drillInto(s); });
    }

    addSeparator();
    addItem(isProtected ? 'Protected (Unprotect to Trash)' : 'Move to Trash…', false, function() {
      if (!canRemove) return;
      window.diskDeletePath(s.fullPath, s.name, s.size, 'trash');
    }, !canRemove);
    addItem('Delete Permanently…', true, function() {
      if (!canRemove) return;
      window.diskDeletePath(s.fullPath, s.name, s.size, 'permanent');
    }, !canRemove);

    // Offscreen first so it can be measured, then placed. Flipping rather than
    // clamping keeps the corner nearest the pointer anchored, which is what
    // macOS does when a menu meets an edge.
    menuEl.style.visibility = 'hidden';
    document.body.appendChild(menuEl);
    var r = menuEl.getBoundingClientRect();
    var left = x + r.width > window.innerWidth - 8 ? Math.max(8, x - r.width) : x;
    var top = y + r.height > window.innerHeight - 8 ? Math.max(8, y - r.height) : y;
    menuEl.style.left = left + 'px';
    menuEl.style.top = top + 'px';
    menuEl.style.visibility = '';

    document.addEventListener('mousedown', onMenuOutside, true);
    document.addEventListener('keydown', onMenuKey, true);
    window.addEventListener('blur', closeSegmentMenu);
    window.addEventListener('resize', closeSegmentMenu);
    document.addEventListener('scroll', closeSegmentMenu, true);
  }

  window.diskRevealInFinder = function(path) {
    window.revealPath(path);
  };

  window.diskOpenExternal = function(path) {
    if (!path) return;
    if (typeof window.openNativePath === 'function') {
      window.openNativePath(path);
      return;
    }
    window.revealPath(path);
  };

  window.diskQuickLook = function(path) {
    if (!path) return;
    var ql = window.quickLookPath;
    if (typeof ql === 'function' && ql(path)) return;
    window.revealPath(path);
  };

  function updateAfterRemoval(paths) {
    // A result already in flight can still contain what just disappeared.
    for (const target of paths) pendingRemovals.set(target, lastChange + 1);
    removePaths(paths);
    changesPending = true;
    void refreshVolume(true);
  }

  window.diskCopyPath = async function(path) {
    if (!path || typeof window.nativeCopy !== 'function') return;
    const ok = await window.nativeCopy(path);
    if (ok && typeof window.nativeNotify === 'function')
      void window.nativeNotify('Path copied to clipboard', { type: 'info', subtitle: 'Disk Usage', sound: 'silent' });
  };

  window.diskToggleProtect = async function(path, name) {
    if (!path) return;
    const current = readDiskState('protectedPaths') || [];
    const already = current.includes(path);
    try {
      await diskPost(already ? 'unprotect-path' : 'protect-path', { path, reason: 'Protected from Disk Usage' });
      const next = already ? current.filter(item => item !== path) : current.concat([path]);
      patchDiskScope({ protectedPaths: next });
      if (typeof window.nativeNotify === 'function')
        void window.nativeNotify((already ? 'Removed protection for ' : 'Protected ') + (name || path), { type: 'success', subtitle: 'Disk Usage' });
    } catch (error) {
      if (typeof window.nativeNotify === 'function')
        void window.nativeNotify(error.message || 'Could not update protection', { type: 'error', subtitle: 'Disk Usage' });
    }
  };

  window.diskDeletePath = async function(path, name, sizeBytes, mode) {
    if (window.__diskLiveScanning || cleanupBusy) return;
    const deleteMode = mode === 'permanent' ? 'permanent' : 'trash';
    const permanent = deleteMode === 'permanent';
    cleanupBusy = true;
    patchDiskScope({ cleanupBusy });
    let attempted = false;
    try {
      const ok = await window.nativeConfirm({
        title: permanent ? 'Permanently delete “' + name + '”?' : 'Move “' + name + '” to the Trash?',
        message: permanent
          ? fmtBytes(sizeBytes || 0) + ' will be permanently removed from ' + path + '. This cannot be undone.'
          : fmtBytes(sizeBytes || 0) + ' moves to the Trash from ' + path + '. You can put it back from Finder.',
        confirmLabel: permanent ? 'Delete permanently' : 'Move to Trash',
        destructive: true,
        recoverable: !permanent,
      });
      if (!ok) return;
      attempted = true;
      await window.trackRemoval({
        title: permanent ? 'Deleting “' + name + '”…' : 'Moving “' + name + '” to the Trash…',
        finished: permanent ? '“' + name + '” deleted' : '“' + name + '” moved to the Trash',
        target: name,
        trash: !permanent,
      }, async () => ({ ...await diskPost('delete-path', { path, mode: deleteMode }), succeeded: [path] }));
      updateAfterRemoval([path]);
    } catch (_) {
    } finally {
      cleanupBusy = false;
      patchDiskScope({ cleanupBusy });
      if (attempted) void pollChanges();
    }
  };

  async function loadSuggestions(force = false) {
    if (!mountedPanel?.isConnected || (suggestionsPending && !force)) return;
    const owner = mountedPanel;
    const request = ++suggestionsRequest;
    suggestionsPending = true;
    lastSuggestions = Date.now();
    patchDiskScope({ suggestionsLoading: true, suggestionsError: '' });
    try {
      const result = await diskPost('disk-suggestions');
      if (owner !== mountedPanel || request !== suggestionsRequest) return;
      patchDiskScope({ suggestions: result.suggestions, suggestionsReady: true });
      diskExec('applySuggestionFilters()');
    } catch (error) {
      if (owner === mountedPanel && request === suggestionsRequest) patchDiskScope({ suggestionsError: error.message });
    } finally {
      if (request === suggestionsRequest) {
        suggestionsPending = false;
        if (owner === mountedPanel) patchDiskScope({ suggestionsLoading: false });
      }
    }
  }

  async function loadHistory() {
    const owner = mountedPanel;
    if (!owner?.isConnected) return;
    const request = ++historyRequest;
    patchDiskScope({ historyError: '', historyLoading: true });
    try {
      const history = await diskPost('cleanup-stats');
      if (owner === mountedPanel && request === historyRequest)
        patchDiskScope({ history });
    } catch (error) {
      if (owner === mountedPanel && request === historyRequest)
        patchDiskScope({ historyError: error.message });
    } finally {
      if (owner === mountedPanel && request === historyRequest) patchDiskScope({ historyLoading: false });
    }
  }

  window.diskLoadHistory = loadHistory;
  window.diskHistorySource = source => ({
    'ai-worktrees': 'AI Worktrees',
    'disk': 'Disk Usage',
    'disk-tree': 'Disk Usage',
    'cleanup': 'Quick Clean',
    'schedule': 'Scheduled Cleanup',
    'trash': 'Trash',
  })[source] || source.replace(/(^|-)([a-z])/g, (match, prefix, letter) => (prefix ? ' ' : '') + letter.toUpperCase());

  window.diskLoadSuggestions = () => loadSuggestions(true);
  window.diskFormatBytes = fmtBytes;

  window.diskFilterSuggestions = function(items, category, search, tool, age, minMB, order) {
    const query = search.trim().toLowerCase();
    const days = Number(age);
    const minimum = Number(minMB) * 1e6;
    const cutoff = Date.now() - days * 86_400_000;
    const result = items.filter(item =>
      (category === 'all' || category === item.category)
      && (tool === 'all' || item.tool === tool)
      && (!days || item.modifiedAt <= cutoff)
      && (!minimum || item.sizeBytes >= minimum)
      && (!query || [item.name, item.project, item.path, item.detail].some(value => value?.toLowerCase().includes(query))));
    if (order === 'oldest') result.sort((a, b) => a.modifiedAt - b.modifiedAt);
    else if (order === 'newest') result.sort((a, b) => b.modifiedAt - a.modifiedAt);
    else result.sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || a.modifiedAt - b.modifiedAt);
    return result;
  };

  window.diskRemoveWorktrees = async function(paths, days) {
    if (!paths.length || cleanupBusy || (window.__diskLiveScanning && !scanParameters.backgroundRefresh)) return;
    cleanupBusy = true;
    patchDiskScope({ cleanupBusy });
    let attempted = false;
    const shown = readDiskState('suggestions') || [];
    const selected = new Set(paths);
    const size = shown.reduce((total, item) => total + (selected.has(item.path) ? item.sizeBytes || 0 : 0), 0);
    try {
      const description = days ? ' Git rechecks for file changes in the last ' + days + (days === 1 ? ' day.' : ' days.') : '';
      const confirmed = await window.nativeConfirm({
        title: 'Remove ' + paths.length + (paths.length === 1 ? ' AI worktree?' : ' AI worktrees?'),
        message: (size ? fmtBytes(size) + ' measured. ' : '') + 'Git permanently removes clean checkouts, including ignored files. Locked worktrees, local changes and detached commits without a branch or tag are kept.' + description,
        confirmLabel: 'Remove permanently', destructive: true,
      });
      if (!confirmed) return;
      attempted = true;
      await window.trackRemoval({
        title: 'Checking and removing worktrees…',
        finished: 'AI worktree cleanup finished',
        target: 'Worktree Cleanup',
        total: paths.length,
      }, async advance => {
        const removed = [];
        const skipped = [];
        const failed = [];
        let measuredBytes = 0;
        let historyError = '';
        let error = '';
        for (let offset = 0; offset < paths.length; offset += 8) {
          const batch = paths.slice(offset, offset + 8);
          let result;
          try { result = await diskPost('disk-remove-worktrees', { paths: batch, days: Number(days) }); }
          catch (problem) { error = problem.message; break; }

          const succeeded = result.outcomes.filter(item => item.removed).map(item => item.path);
          removed.push(...succeeded);
          measuredBytes += result.removedBytes || 0;
          historyError ||= result.historyError || '';
          for (const item of result.outcomes) {
            if (item.failed) failed.push({ path: item.path, error: item.failed });
            else if (!item.removed) skipped.push({ path: item.path, reason: item.skipped || 'Worktree was kept.' });
          }

          updateAfterRemoval(succeeded);
          if (succeeded.length) {
            const gone = new Set(succeeded);
            const suggestions = readDiskState('suggestions');
            if (suggestions) {
              patchDiskScope({ suggestions: suggestions.filter(item => !gone.has(item.path)) });
              diskExec('applySuggestionFilters()');
              diskExec('selectedSuggestions = selectedSuggestions.filter(path => !' + JSON.stringify(succeeded) + '.includes(path))');
            }
          }
          advance(offset + batch.length);
        }
        return { succeeded: removed, skipped, failed, error, historyError, measuredBytes };
      });
    } catch (_) {
    } finally {
      cleanupBusy = false;
      patchDiskScope({ cleanupBusy });
      if (attempted) {
        if (readDiskState('diskView') === 'cleanup') void loadSuggestions(true);
        if (readDiskState('diskView') === 'history') void loadHistory();
        void pollChanges();
      }
    }
  };

  diskPanelMount();
})();
