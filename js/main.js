/* SDPI - IFPA Campus Óbidos | página principal (vitrine). Os dados ficam no Supabase. */
const db = supabaseClient;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const size = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '');
const ico = id => `<svg class="ico" aria-hidden="true"><use href="#i-${id}"/></svg>`;

/* ---------- Configuração ---------- */
const BUCKET_PDF = 'sdpi-documents', BUCKET_IMG = 'sdpi-images';
const MAX_PDF_SIZE = 10 * 1024 * 1024, MAX_IMG_SIZE = 5 * 1024 * 1024;   // 1 artigo (PDF) por projeto
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const NO_IMG = 'img/sem-imagem.svg';
const CATEGORIES = ['Informática', 'TADS', 'Meio Ambiente', 'Agropecuária', 'Floresta', 'LEDOC', 'Outro'];
const FEATURED = 3, PAGE = 9;        // carrossel = os 3 mais visualizados; vitrine mostra 9 por vez
const VIEW_COOLDOWN = 24 * 60 * 60 * 1000;
const LINK_TTL = 6 * 60 * 60;   // links assinados (arquivos privados) valem 6 horas

const extOf = name => String(name).split('.').pop().toLowerCase();
const safeName = name => name.replace(/[^a-zA-Z0-9._-]/g, '_');
const safeUrl = url => (/^https?:\/\//i.test(url || '') ? url : '');   // só links http/https
/* Link digitado no formulário: aceita com ou sem https://. Vazio = null; inválido = false */
function normalizeUrl(text) {
    const value = text.trim();
    if (!value) return null;
    try {
        const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value);
        return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? url.href : false;
    } catch { return false; }
}
/* image_url guarda o caminho da capa no Storage. Devolve null para imagens do próprio site (img/...).
   Também aceita o formato antigo (endereço público completo). */
const imagePathOf = value => {
    const v = String(value || '');
    if (!v || v.startsWith('img/')) return null;
    const m = v.match(/\/storage\/v1\/object\/(?:public|sign)\/sdpi-images\/([^?]+)/);
    return m ? decodeURIComponent(m[1]) : (/^https?:/.test(v) ? null : v);
};
/* Arquivos ficam em pastas privadas: para mostrar, o site pede ao Supabase um link assinado e temporário */
async function signedUrls(bucket, paths) {
    if (!paths.length) return {};
    const { data, error } = await db.storage.from(bucket).createSignedUrls(paths, LINK_TTL);
    if (error) { console.warn('Não foi possível gerar os links das imagens:', error); return {}; }
    return Object.fromEntries((data || []).filter(d => d.signedUrl).map(d => [d.path, d.signedUrl]));
}

/* ---------- Estado ---------- */
let user = null, isAdmin = false, projects = [], slide = 0;
let filter = 'Todos', query = '', shown = PAGE;
let editingProject = null, pickedImage = null, pickedPdf = null;

const featured = () => [...projects]
    .sort((a, b) => b.views - a.views || new Date(b.created) - new Date(a.created))
    .slice(0, FEATURED);
/* Só esconde/mostra botões; quem realmente bloqueia é o banco (RLS). */
const canManage = p => !!user && (p.userId === user.id || isAdmin);

function toast(msg, type = 'info') {
    const t = document.createElement('div');
    t.className = 'toast toast-' + type;
    t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    t.textContent = msg;
    $('toasts').appendChild(t);
    setTimeout(() => t.classList.add('out'), 4500);
    setTimeout(() => t.remove(), 5000);
}

/* Linha do banco -> objeto usado na tela */
function mapProject(row, authorName, signedImages) {
    const stats = [].concat(row.project_stats || [])[0];
    const doc = [].concat(row.project_documents || [])[0];   // o artigo (1 PDF por projeto)
    const imgPath = imagePathOf(row.image_url);
    return {
        id: row.id, title: row.title, category: row.category, type: row.project_type || 'Projeto',
        url: safeUrl(row.project_url), summary: row.summary || '',
        img: imgPath ? (signedImages[imgPath] || NO_IMG) : (row.image_url || NO_IMG), imgPath,
        author: authorName || 'Autor não identificado', userId: row.user_id, created: row.created_at,
        views: Number(stats?.views || 0),
        article: doc ? { id: doc.id, name: doc.file_name, size: Number(doc.file_size || 0), path: doc.file_path } : null
    };
}

/* ---------- Janelas ---------- */
function openModal(id) {
    const el = $(id);
    el.classList.remove('hidden');
    document.body.classList.add('modal-open');
    (el.querySelector('#projTitle, .detail-close') || el).focus();
}
function closeModals() {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
    document.body.classList.remove('modal-open');
}

/* ---------- Ações dos botões (atributo data-act) ---------- */
const actions = {
    scroll: id => $(id).scrollIntoView({ behavior: 'smooth' }),
    move: n => goTo(slide + Number(n)),
    go: i => goTo(Number(i)),
    open: () => (user ? openForm() : location.href = 'login.html?motivo=enviar'),
    edit: id => { const p = projects.find(x => x.id === id); if (p) openForm(p); },
    close: closeModals,
    zoom: src => { $('lightboxImg').src = src; $('lightbox').classList.remove('hidden'); },
    'close-zoom': () => $('lightbox').classList.add('hidden'),
    detail: id => showDetail(id),
    filter: value => { filter = value; shown = PAGE; renderVitrine(); },
    more: () => { shown += PAGE; renderVitrine(); },
    clear: () => { filter = 'Todos'; query = ''; $('vitrineSearch').value = ''; shown = PAGE; renderVitrine(); },
    'remove-image': () => setImage(null),
    'remove-pdf': () => { pickedPdf = null; renderPdf(); },
    article: id => openArticle(projects.find(p => p.id === id)),
    logout: async () => { await db.auth.signOut(); location.reload(); },
    delete: id => deleteProject(id)
};

document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('click', async e => {
        if (e.target.classList.contains('modal-overlay')) return closeModals();
        const el = e.target.closest('[data-act]');
        if (!el || !actions[el.dataset.act]) return;
        e.preventDefault();
        try { await actions[el.dataset.act](el.dataset.arg); }
        catch (error) {
            console.error(error);
            toast('Não foi possível concluir esta ação: ' + error.message, 'error');
        }
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (!$('lightbox').classList.contains('hidden')) actions['close-zoom']();
        else closeModals();
    });
    $('lightbox').addEventListener('click', actions['close-zoom']);

    /* Capa que não carrega vira "sem imagem" */
    document.addEventListener('error', e => {
        const img = e.target;
        if (img.tagName !== 'IMG') return;
        if (!img.src.endsWith(NO_IMG)) img.src = NO_IMG;
    }, true);

    /* Menu do celular (botão de três risquinhos) */
    const header = document.querySelector('header');
    const setNav = open => {
        header.classList.toggle('nav-open', open);
        $('navToggle').setAttribute('aria-expanded', String(open));
        $('navToggle').setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    };
    $('navToggle').addEventListener('click', () => setNav(!header.classList.contains('nav-open')));
    $('mainNav').addEventListener('click', e => { if (e.target.closest('a')) setNav(false); });

    $('projectForm').addEventListener('submit', saveProject);
    $('projSummary').addEventListener('input', updateSummaryCount);
    $('vitrineSearch').addEventListener('input', e => { query = e.target.value; shown = PAGE; renderVitrine(); });
    $('projImage').addEventListener('change', e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        if (!['png', 'jpg', 'jpeg'].includes(extOf(file.name)) || file.size > MAX_IMG_SIZE) {
            return toast('A imagem precisa ser JPG ou PNG de até 5 MB.', 'error');
        }
        setImage(file);
    });
    $('projArticle').addEventListener('change', e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        if (extOf(file.name) !== 'pdf' || file.size > MAX_PDF_SIZE) return toast(`"${file.name}" não é permitido. Use um PDF de até 10 MB.`, 'error');
        pickedPdf = file;
        renderPdf();
    });
    init();
});

/* ---------- Início: visitante, usuário ou administrador ---------- */
async function init() {
    try {
        const { data: { session } } = await db.auth.getSession();
        if (session) {
            const au = session.user;
            const [{ data: profile }, { data: adm }] = await Promise.all([
                db.from('profiles').select('name').eq('id', au.id).maybeSingle(),
                db.from('admin_users').select('user_id').eq('user_id', au.id).maybeSingle()
            ]);
            user = { id: au.id, name: profile?.name || au.user_metadata?.name || au.email };
            isAdmin = !!adm;
        }
    } catch (error) { console.warn('Sessão não verificada, seguindo como visitante:', error); }

    $('userDisplay').textContent = user ? `Olá, ${user.name}` : '';
    $('userDisplay').classList.toggle('hidden', !user);
    $('logoutBtn').classList.toggle('hidden', !user);
    $('loginBtn').classList.toggle('hidden', !!user);
    $('adminTag').classList.toggle('hidden', !isAdmin);

    try { await loadProjects(); }
    catch (error) {
        console.error(error);
        toast('Não foi possível carregar os projetos: ' + error.message, 'error');
        projects = [];
        renderAll();
    }
}

async function loadProjects() {
    const [{ data, error }, { data: profiles, error: profileError }] = await Promise.all([
        db.from('projects').select('*, project_documents(*), project_stats(views)').order('created_at', { ascending: false }),
        db.from('profiles').select('id,name')
    ]);
    if (error) throw error;
    if (profileError) throw profileError;
    const nameById = Object.fromEntries((profiles || []).map(p => [p.id, p.name]));
    const signedImages = await signedUrls(BUCKET_IMG, (data || []).map(r => imagePathOf(r.image_url)).filter(Boolean));
    projects = (data || []).map(row => mapProject(row, nameById[row.user_id], signedImages));
    renderAll();
}

function renderAll() { renderCarousel(); renderVitrine(); }

/* ---------- Formulário de envio e edição ---------- */
function openForm(project = null) {
    if (project && !canManage(project)) return toast('Você só pode editar os seus próprios projetos.', 'error');
    closeModals();
    editingProject = project;
    pickedPdf = null;
    $('projectForm').reset();
    if (project) {
        $('projTitle').value = project.title;
        $('projCategory').value = project.category;
        $('projType').value = project.type;
        $('projSummary').value = project.summary;
        $('projUrl').value = project.url;
    }
    $('formTitle').textContent = project ? 'Editar projeto' : 'Enviar projeto';
    $('formSubtitle').textContent = project
        ? 'Atualize as informações, a capa ou o artigo em PDF do seu projeto.'
        : 'Preencha todos os campos para publicar na vitrine.';
    $('formSubmitBtn').textContent = project ? 'Salvar alterações' : 'Publicar na vitrine';
    setImage(null);
    renderPdf();
    updateSummaryCount();
    openModal('formModalOverlay');
}

function updateSummaryCount() { $('summaryCount').textContent = `${$('projSummary').value.length} / 2000`; }

/* Mostra a imagem escolhida; sem escolha, mostra a capa atual (na edição) */
function setImage(file) {
    const box = $('imagePreview');
    if (box.dataset.url) { URL.revokeObjectURL(box.dataset.url); delete box.dataset.url; }
    pickedImage = file;
    const current = editingProject && editingProject.img !== NO_IMG ? editingProject.img : null;   // capa atual (já com link)
    if (file) {
        box.dataset.url = URL.createObjectURL(file);
        box.innerHTML = `<img src="${box.dataset.url}" alt="Pré-visualização da imagem escolhida"><button type="button" class="link-btn" data-act="remove-image">Remover imagem</button>`;
        $('imageName').textContent = file.name;
    } else if (current) {
        box.innerHTML = `<img src="${esc(current)}" alt="Capa atual do projeto"><span class="form-hint">Capa atual (escolha outra imagem só se quiser trocar)</span>`;
        $('imageName').textContent = 'Capa atual mantida';
    } else {
        box.innerHTML = '';
        $('imageName').textContent = 'Nenhuma imagem escolhida';
    }
    box.classList.toggle('hidden', !file && !current);
}

/* Mostra o artigo escolhido; sem escolha, mostra o artigo atual (na edição) */
function renderPdf() {
    const current = editingProject?.article;
    const line = (name, bytes, extra) => `<li><span class="file-name">${ico('file-pdf')} ${esc(name)} <small>${size(bytes)}${extra}</small></span>`;
    $('fileList').innerHTML = pickedPdf
        ? `${line(pickedPdf.name, pickedPdf.size, current ? ' · substitui o atual' : '')}<button type="button" class="link-btn" data-act="remove-pdf">Remover</button></li>`
        : current ? `${line(current.name, current.size, ' · atual')}</li>` : '';
    $('pdfHint').textContent = pickedPdf ? 'Artigo escolhido'
        : current ? 'Escolha outro PDF só se quiser substituir o artigo' : 'Obrigatório: o artigo do projeto, em PDF de até 10 MB';
    $('pdfButton').textContent = pickedPdf || current ? 'Trocar PDF' : 'Escolher PDF';
}

async function uploadFile(bucket, path, file) {
    const { error } = await db.storage.from(bucket).upload(path, file, { cacheControl: '3600', contentType: MIME[extOf(file.name)] });
    if (error) throw error;
    return path;
}
async function removeFile(bucket, path) {
    if (path) await db.storage.from(bucket).remove([path]).catch(() => {});
}

/* Publica um projeto novo ou salva a edição.
   Se algo falhar no meio, desfaz tudo o que foi criado nesta tentativa. */
async function saveProject(e) {
    e.preventDefault();
    if (!user) return toast('Entre na sua conta para enviar um projeto.', 'error');
    const editing = editingProject;
    if (!editing && !pickedImage) return toast('Escolha uma imagem de capa para continuar.', 'error');
    if (!pickedPdf && !editing?.article) return toast('Adicione o artigo do projeto em PDF para continuar.', 'error');
    const link = normalizeUrl($('projUrl').value);
    if (link === false) return toast('O link do projeto não parece válido. Exemplo: github.com/usuario/projeto', 'error');

    const owner = editing ? editing.userId : user.id;   // arquivos ficam sempre na pasta do autor
    const v = id => $(id).value.trim();
    const fields = { title: v('projTitle'), category: v('projCategory'), project_type: v('projType'), summary: v('projSummary'), project_url: link };
    const uploaded = [];       // arquivos enviados nesta tentativa (apagados se algo falhar)
    let createdId = null;
    const submit = $('formSubmitBtn');
    submit.disabled = true;
    try {
        let newImagePath = null;
        if (pickedImage) {
            newImagePath = await uploadFile(BUCKET_IMG, `${owner}/${crypto.randomUUID()}-${safeName(pickedImage.name)}`, pickedImage);
            uploaded.push({ bucket: BUCKET_IMG, path: newImagePath });
            fields.image_url = newImagePath;
        }

        let projectId = editing?.id;
        if (editing) {
            // sem permissão, o banco não dá erro: só devolve 0 linhas
            const { data, error } = await db.from('projects').update(fields).eq('id', editing.id).select('id');
            if (error) throw error;
            if (!data?.length) throw new Error('o banco não autorizou a alteração deste projeto');
            if (newImagePath) {   // a capa nova já está em uso: a antiga pode sair
                uploaded.pop();
                await removeFile(BUCKET_IMG, editing.imgPath);
            }
        } else {
            const { data, error } = await db.from('projects').insert({ ...fields, user_id: user.id }).select('id').single();
            if (error) throw error;
            projectId = createdId = data.id;
        }

        if (pickedPdf) {
            const path = await uploadFile(BUCKET_PDF, `${owner}/${projectId}/${crypto.randomUUID()}-${safeName(pickedPdf.name)}`, pickedPdf);
            uploaded.push({ bucket: BUCKET_PDF, path });
            const doc = { file_name: pickedPdf.name, file_path: path, file_size: pickedPdf.size };
            const old = editing?.article;
            const { data, error } = old
                ? await db.from('project_documents').update(doc).eq('id', old.id).select('id')          // troca o artigo
                : await db.from('project_documents').insert({ ...doc, project_id: projectId, user_id: owner }).select('id');
            if (error) throw error;
            if (!data?.length) throw new Error('o banco não autorizou a gravação do artigo');
            uploaded.pop();
            if (old) await removeFile(BUCKET_PDF, old.path);
        }

        toast(editing ? 'Projeto atualizado com sucesso!' : 'Projeto publicado na vitrine!', 'ok');
        closeModals();
        if (!editing) { slide = 0; actions.clear(); }
        await loadProjects();
        if (!editing) actions.scroll('vitrineSection');
    } catch (error) {
        console.error(error);
        if (createdId) await db.from('projects').delete().eq('id', createdId);   // desfaz o projeto incompleto
        await Promise.all(uploaded.map(u => removeFile(u.bucket, u.path)));
        toast('Não foi possível salvar o projeto: ' + error.message, 'error');
        if (editing) await loadProjects().catch(() => {});
    } finally {
        submit.disabled = false;
    }
}

async function deleteProject(id) {
    const project = projects.find(p => p.id === id);
    if (!project || !canManage(project)) return toast('Você só pode apagar os seus próprios projetos.', 'error');
    const question = project.userId === user.id
        ? 'Tem certeza que deseja remover este projeto da vitrine?'
        : `Apagar o projeto "${project.title}" de ${project.author}? Esta ação não pode ser desfeita.`;
    if (!confirm(question)) return;

    // 1º o registro (o registro do artigo sai junto, por cascade); depois os arquivos
    const { data, error } = await db.from('projects').delete().eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('o banco não autorizou a exclusão');
    await removeFile(BUCKET_PDF, project.article?.path);
    await removeFile(BUCKET_IMG, project.imgPath);
    closeModals();
    toast('Projeto removido.', 'ok');
    await loadProjects();
}

/* ---------- Visualizações ----------
   Contam ao abrir os detalhes, 1x por dia por visitante e projeto. O banco faz a conferência de
   verdade (hash do visitante, robôs e limite por IP); aqui só evitamos pedidos repetidos. */
function visitorId() {
    try {
        let id = localStorage.getItem('sdpi_visitor');
        if (!id) { id = crypto.randomUUID(); localStorage.setItem('sdpi_visitor', id); }
        return id;
    } catch { return null; }   // sem armazenamento: o banco usa IP + navegador
}

async function registerView(p) {
    if (user && p.userId === user.id) return;   // o autor não conta
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem('sdpi_views') || '{}'); } catch { /* segue vazio */ }
    if (Date.now() - (seen[p.id] || 0) < VIEW_COOLDOWN) return;
    const { error } = await db.rpc('register_project_view', { p_project: p.id, p_visitor: visitorId() });
    if (error) return console.warn('Não foi possível registrar a visualização:', error);
    seen[p.id] = Date.now();
    try { localStorage.setItem('sdpi_views', JSON.stringify(seen)); } catch { /* tudo bem */ }
    p.views += 1;
    document.querySelectorAll(`[data-views="${p.id}"]`).forEach(el => { el.textContent = viewsLabel(p.views); });
}

/* ---------- Peças de interface ---------- */
const viewsLabel = n => `${n} ${n === 1 ? 'visualização' : 'visualizações'}`;
const tagsHtml = p => `<div class="slide-tags"><span class="badge badge-curso">${esc(p.category)}</span><span class="badge badge-tipo">${esc(p.type)}</span></div>`;
const articlesHtml = p => (p.article ? `
    <div class="slide-articles"><span class="slide-articles-label">${ico('file-pdf')} Artigo</span>
        <button type="button" class="btn-article" data-act="article" data-arg="${esc(p.id)}" title="${esc(p.article.name)}">
            ${ico('download')}<span>${esc(p.article.name)}</span> <small>${size(p.article.size)}</small>
        </button>
    </div>` : '');

/* Abre o artigo com um link assinado e temporário. A aba é aberta já no clique
   (senão o navegador bloqueia como pop-up) e recebe o endereço quando o link fica pronto. */
async function openArticle(p) {
    if (!p?.article) return;
    const tab = window.open('', '_blank');
    const { data, error } = await db.storage.from(BUCKET_PDF).createSignedUrl(p.article.path, LINK_TTL);
    if (error || !data?.signedUrl) {
        tab?.close();
        throw new Error('o artigo não está disponível agora');
    }
    if (tab) { tab.opener = null; tab.location.href = data.signedUrl; }
    else location.href = data.signedUrl;
}
const manageHtml = p => (canManage(p) ? `
    <button type="button" class="edit-project-btn" data-act="edit" data-arg="${esc(p.id)}">${ico('pen')} Editar</button>
    <button type="button" class="delete-project-btn" data-act="delete" data-arg="${esc(p.id)}">${ico('trash-can')} Apagar</button>` : '');
const linkHtml = p => (p.url ? `<a class="btn-visit-project" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${ico('arrow-up-right-from-square')} Ver projeto online</a>` : '');

/* Janela de detalhes */
function showDetail(id) {
    const p = projects.find(x => x.id === id);
    if (!p) return;
    const hasImg = p.img !== NO_IMG;
    $('detailBody').innerHTML = `
        <div class="detail-media">
            <button type="button" class="detail-frame" ${hasImg ? `data-act="zoom" data-arg="${esc(p.img)}" title="Clique para ampliar"` : 'tabindex="-1" style="cursor:default"'}>
                <img src="${esc(p.img)}" alt="Imagem do projeto ${esc(p.title)}">
            </button>
            ${hasImg ? `<button type="button" class="detail-zoom" data-act="zoom" data-arg="${esc(p.img)}">${ico('search')} Ampliar imagem</button>` : ''}
        </div>
        <div class="detail-info">
            ${tagsHtml(p)}
            <h3 id="detailTitle">${esc(p.title)}</h3>
            <p class="detail-meta">
                <span class="meta-item">${ico('user')} Por <strong>${esc(p.author)}</strong></span>
                ${p.created ? `<span class="meta-item">Publicado em ${fmtDate(p.created)}</span>` : ''}
            </p>
            <div class="detail-section">
                <span class="detail-label">Resumo</span>
                <p class="detail-summary">${esc(p.summary)}</p>
            </div>
            ${articlesHtml(p)}
            <div class="slide-actions">${linkHtml(p)}${manageHtml(p)}</div>
        </div>`;
    openModal('detailOverlay');
    registerView(p);
}

/* Carrossel: os projetos mais visualizados */
function slideHtml(p) {
    return `
        <article class="slide">
            <div class="slide-img"><img src="${esc(p.img)}" alt="Imagem do projeto ${esc(p.title)}"></div>
            <div class="slide-info">
                ${tagsHtml(p)}
                <h4>${esc(p.title)}</h4>
                <p>${esc(p.summary)}</p>
                ${articlesHtml(p)}
                <div class="slide-footer-row">
                    <div class="author">${ico('user')} <span>Autor: ${esc(p.author)}</span></div>
                    <div class="slide-actions">
                        <span class="views" title="Visualizações">${ico('eye')} <span data-views="${esc(p.id)}">${viewsLabel(p.views)}</span></span>
                        <button type="button" class="btn-article" data-act="detail" data-arg="${esc(p.id)}">Ver detalhes</button>
                    </div>
                </div>
            </div>
        </article>`;
}

function renderCarousel() {
    const list = featured();
    $('carouselSlides').innerHTML = list.map(slideHtml).join('') ||
        '<div class="slide slide-empty"><p>Nenhum projeto na vitrine ainda. Use "Enviar projeto" para publicar o primeiro.</p></div>';
    $('carouselDots').innerHTML = list.map((_, i) => `<div class="dot" data-act="go" data-arg="${i}"></div>`).join('');
    goTo(slide < list.length ? slide : 0);
}

function goTo(i) {
    const n = featured().length;
    if (!n) return;
    slide = (i + n) % n;   // dá a volta: depois do último vem o primeiro
    $('carouselSlides').style.transform = `translateX(${-slide * 100}%)`;
    document.querySelectorAll('.dot').forEach((d, k) => d.classList.toggle('active', k === slide));
}

/* Vitrine: todos os projetos, com busca e filtro por área/curso */
function cardHtml(p) {
    return `
        <article class="pcard">
            <div class="pcard-img"><img src="${esc(p.img)}" alt="" loading="lazy"></div>
            <div class="pcard-body">
                ${tagsHtml(p)}
                <h4><button type="button" class="pcard-link" data-act="detail" data-arg="${esc(p.id)}">${esc(p.title)}</button></h4>
                <p>${esc(p.summary)}</p>
                <div class="pcard-foot">
                    <span class="author">${ico('user')} <span>${esc(p.author)}</span></span>
                    ${p.article ? `<span class="pcard-docs">${ico('file-pdf')} Artigo</span>` : ''}
                </div>
            </div>
        </article>`;
}

function renderVitrine() {
    const total = projects.length;
    $('vitrineCount').textContent = total
        ? `${total} ${total === 1 ? 'projeto publicado' : 'projetos publicados'} pelos estudantes do campus.`
        : 'Ainda não há projetos publicados.';
    $('vitrineToolbar').classList.toggle('hidden', !total);

    // filtros: áreas oficiais que têm projeto, depois qualquer outra que exista no banco
    const used = new Set(projects.map(p => p.category));
    const cats = [...CATEGORIES.filter(c => used.has(c)), ...[...used].filter(c => !CATEGORIES.includes(c))];
    if (!cats.includes(filter)) filter = 'Todos';
    $('vitrineChips').innerHTML = ['Todos', ...cats].map(c => {
        const count = c === 'Todos' ? total : projects.filter(p => p.category === c).length;
        return `<button type="button" class="chip${c === filter ? ' active' : ''}" data-act="filter" data-arg="${esc(c)}" aria-pressed="${c === filter}">${esc(c)} <span>${count}</span></button>`;
    }).join('');

    const q = plain(query);
    const list = projects.filter(p =>
        (filter === 'Todos' || p.category === filter) &&
        (!q || plain(`${p.title} ${p.summary} ${p.author} ${p.category} ${p.type}`).includes(q)));

    $('vitrineGrid').innerHTML = list.slice(0, shown).map(cardHtml).join('');
    $('vitrineEmpty').classList.toggle('hidden', list.length > 0);
    $('vitrineEmpty').innerHTML = !total
        ? '<p>Nenhum projeto por aqui ainda.</p><button type="button" class="btn btn-primary" data-act="open">Enviar o primeiro projeto</button>'
        : '<p>Nenhum projeto encontrado com esses filtros.</p><button type="button" class="btn btn-secondary" data-act="clear">Limpar filtros</button>';
    $('vitrineMore').classList.toggle('hidden', list.length <= shown);
}
