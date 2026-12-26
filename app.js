(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const S = window.WishStore;
  let category = 'all';
  let hideTaken = false;
  let modalBusy = false;
  let toastTimer;
  let startedAt = Date.now();
  const dialog = $('#dialog');

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function plural(n, forms) {
    const a = n % 100, b = n % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b === 1) return forms[0];
    if (b >= 2 && b <= 4) return forms[1];
    return forms[2];
  }
  function toast(message) {
    const t = $('#toast');
    t.textContent = message;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  function renderFilters() {
    const root = $('#filters');
    root.replaceChildren();
    [{id:'all',label:'Все'}, ...WISHLIST.categories].forEach(c => {
      const b = el('button', 'filter' + (category === c.id ? ' active' : ''), c.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(category === c.id));
      b.dataset.filter = c.id;
      b.addEventListener('click', () => {
        category = c.id;
        renderFilters(); render();
        const next = [...root.querySelectorAll('button')].find(x => x.dataset.filter === c.id);
        if (next) next.focus({preventScroll:true});
      });
      root.append(b);
    });
  }

  function card(item, index) {
    const r = S.get(item.id);
    const mine = S.isMine(item.id);
    const st = S.status();
    const c = el('article', 'card' + (r ? ' reserved' : '') + (mine ? ' mine' : ''));
    c.dataset.id = item.id;

    const top = el('div','card-top');
    const meta = el('div','card-meta');
    meta.append(el('span','number',String(index+1).padStart(2,'0')));
    meta.append(el('span','tag' + (item.author ? ' book-tag' : ''),item.tag));
    const badge = el('span','badge' + (r ? ' taken' : ''), r ? 'Забито' : (st.online || hasCached ? 'Свободно' : '…'));
    top.append(meta,badge);
    c.append(top);

    const body = el('div','card-body');
    body.append(el('h3','',item.title));
    if (item.author) body.append(el('p','author',item.author));
    c.append(body);

    const bottom = el('div','card-bottom');
    if (r) {
      const info = el('div','reservation-info');
      info.append(el('span','reserved-by',r.name ? 'Забил(а): ' + r.name : 'Забито тайно'));
      if (mine) info.append(el('span','mine-label','Ваша бронь'));
      const cancel = el('button','cancel-link','Снять бронь');
      cancel.type = 'button';
      cancel.dataset.action = 'cancel';
      cancel.addEventListener('click',()=>openCancel(item));
      bottom.append(info,cancel);
    } else {
      const b = el('button','reserve');
      b.type = 'button';
      b.dataset.action = 'reserve';
      b.append(el('span','','Забить подарок'),el('span','arrow','↗'));
      b.disabled = !st.writable;
      b.addEventListener('click',()=>openReserve(item));
      bottom.append(b);
    }
    c.append(bottom);
    return c;
  }

  let hasCached = false;
  function render() {
    const st = S.status();
    if (st.online) hasCached = true;
    const total = WISHLIST.items.length;
    const taken = WISHLIST.items.filter(i => S.get(i.id)).length;
    if (taken) hasCached = true;
    $('#stat-total').textContent = total;
    $('#stat-free').textContent = hasCached ? total-taken : '—';
    $('#stat-taken').textContent = hasCached ? taken : '—';

    const sync = $('#sync');
    sync.className = 'sync ' + (st.online ? (st.writable ? 'online' : 'limited') : (Date.now()-startedAt < 6000 ? '' : 'offline'));
    $('#sync-text').textContent = st.online
      ? (st.writable ? 'Синхронизировано' : 'Ограниченная связь')
      : (Date.now()-startedAt < 6000 ? 'Подключаемся…' : 'Нет связи');

    const notice = $('#notice');
    if (!st.writable && (st.online || Date.now()-startedAt >= 6000)) {
      notice.hidden = false;
      notice.textContent = 'Связь с общим хранилищем нестабильна. Показаны последние известные статусы; бронирование станет доступно после восстановления соединения.';
    } else notice.hidden = true;

    const active = document.activeElement;
    const focusCard = active && active.closest ? active.closest('.card') : null;
    const focusId = focusCard ? focusCard.dataset.id : null;
    const focusAction = focusCard ? active.dataset.action : null;

    const root = $('#catalog');
    const frag = document.createDocumentFragment();
    let visible = 0;
    WISHLIST.categories.forEach((c,ci) => {
      if (category !== 'all' && category !== c.id) return;
      const all = WISHLIST.items.filter(i=>i.cat===c.id);
      const list = all.filter(i=>!hideTaken || !S.get(i.id));
      if (!list.length) return;
      const section = el('section','category');
      section.dataset.category = c.id;
      const head = el('div','category-head');
      const left = el('div','category-title');
      left.append(el('span','category-index','0'+(ci+1)));
      const titles = el('div');
      titles.append(el('p','category-price',c.id==='c4' ? 'Без ограничений' : c.label));
      titles.append(el('h2','',c.title));
      left.append(titles);
      const right = el('div','category-aside');
      right.append(el('p','',c.desc));
      right.append(el('span','category-count',all.length+' '+plural(all.length,['подарок','подарка','подарков'])));
      head.append(left,right);
      section.append(head);

      const groups = c.id === 'c1'
        ? [{label:null,items:list.filter(i=>!i.author)},{label:'С книжной полки',items:list.filter(i=>i.author)}]
        : [{label:null,items:list}];
      groups.forEach(g => {
        if (!g.items.length) return;
        if (g.label) {
          const sub = el('div','subsection');
          sub.append(el('h3','',g.label),el('span','','Художка и нонфикшн · до 2 000 ₽'));
          section.append(sub);
        }
        const grid = el('div','grid');
        g.items.forEach(i=>grid.append(card(i,WISHLIST.items.indexOf(i))));
        section.append(grid);
      });
      visible += list.length;
      frag.append(section);
    });
    if (!visible) {
      const empty = el('div','empty');
      empty.append(el('h2','','Здесь все подарки уже забиты.'),el('p','','Посмотрите другие категории или покажите занятые подарки.'));
      frag.append(empty);
    }
    root.replaceChildren(frag);
    if (focusId && !dialog.open) {
      const next = [...root.querySelectorAll('.card')].find(c=>c.dataset.id===focusId);
      const btn = next && next.querySelector('button');
      if (btn && !btn.disabled) btn.focus({preventScroll:true});
    }
  }

  function closeDialog() {
    if (modalBusy) return;
    dialog.close();
  }
  function openDialog(content) {
    $('#dialog-content').replaceChildren(content);
    if (!dialog.open) dialog.showModal();
  }
  function field(labelText, input, hint) {
    const wrap = el('div','field');
    const label = el('label','',labelText);
    label.htmlFor = input.id;
    const optional = el('span','optional','необязательно');
    label.append(optional);
    wrap.append(label,input);
    if (hint) wrap.append(el('p','hint',hint));
    return wrap;
  }
  function pinInput() {
    const input = el('input');
    input.id='pin'; input.name='pin'; input.type='text';
    input.inputMode='numeric'; input.autocomplete='off';
    input.maxLength=4; input.pattern='[0-9]{4}';
    input.placeholder="Например, 1234";
    input.addEventListener('input',()=>{input.value=input.value.replace(/\D/g,'').slice(0,4);});
    return input;
  }

  function openReserve(item) {
    const form = el('form','modal-form');
    form.append(el('p','eyebrow','Бронирование подарка'));
    const title=el('h2','',item.title); title.id='dialog-title';
    form.append(title);
    if(item.author) form.append(el('p','modal-author',item.author));
    form.append(el('p','modal-intro','Подарок будет отмечен как занятый для всех, кто откроет этот вишлист.'));

    const name=el('input');
    name.id='guest-name'; name.type='text'; name.maxLength=60;
    name.placeholder='Тайный друг'; name.autocomplete='off';

    const anonLabel=el('label','anon');
    const anon=el('input'); anon.type='checkbox'; anon.id='anonymous'; anon.checked=true;
    const anonText=el('span');
    anonText.append(el('strong','','Сохранить сюрприз'),el('span','','Ваше имя нигде не будет сохранено или показано.'));
    anonLabel.append(anon,anonText);

    const nameField=field('Ваше имя',name,'Оставьте пустым, чтобы остаться тайным другом.');
    nameField.hidden=true;
    anon.addEventListener('change',()=>{
      nameField.hidden=anon.checked;
      if(!anon.checked) name.focus();
    });
    form.append(anonLabel,nameField);

    const pin=pinInput();
    form.append(field('Код для отмены брони',pin,'Четыре цифры — чтобы снять бронь с другого устройства. В этом браузере код не понадобится.'));
    const error=el('p','form-error'); error.setAttribute('role','alert'); error.hidden=true;
    const submit=el('button','primary','Забить подарок'); submit.type='submit';
    form.append(error,submit);

    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(modalBusy)return;
      error.hidden=true;
      if(pin.value && !/^\d{4}$/.test(pin.value)){
        error.textContent='Введите ровно четыре цифры или оставьте поле пустым.';
        error.hidden=false; pin.focus(); return;
      }
      setBusy(form,true,'Сохраняем…');
      try {
        await S.reserve(item.id,anon.checked?'':name.value.trim(),pin.value);
        setBusy(form,false);
        dialog.close(); render();
        toast('Готово! Подарок забит за вами.');
      } catch(err) {
        setBusy(form,false);
        error.textContent=err.message || 'Не удалось сохранить бронь.';
        error.hidden=false; render();
      }
    });
    openDialog(form);
  }

  function openCancel(item) {
    const r=S.get(item.id);
    if(!r){toast('Этот подарок уже свободен.');return;}
    const mine=S.isMine(item.id);
    const form=el('form','modal-form');
    form.append(el('p','eyebrow','Отмена бронирования'));
    const title=el('h2','','Снять бронь?');title.id='dialog-title';
    form.append(title,el('p','modal-item',item.title));
    let pin=null;
    if(mine){
      form.append(el('p','modal-intro','Подарок снова станет свободным, и его сможет выбрать кто-то другой.'));
    } else if(r.pinHash){
      form.append(el('p','modal-intro','Введите код из четырёх цифр, который вы задали при бронировании.'));
      pin=pinInput();
      const f=field('Код для отмены брони',pin);
      f.querySelector('.optional').remove();
      pin.required=true;
      form.append(f);
    } else {
      form.append(el('p','modal-intro','Эту бронь можно снять только в том браузере, из которого заняли подарок: код для отмены не был задан.'));
    }
    const error=el('p','form-error');error.setAttribute('role','alert');error.hidden=true;
    form.append(error);
    if(mine || r.pinHash){
      const submit=el('button','primary','Снять бронь');submit.type='submit';form.append(submit);
    }
    const back=el('button','secondary',mine || r.pinHash ? 'Оставить бронь' : 'Понятно');
    back.type='button';back.addEventListener('click',closeDialog);form.append(back);
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(modalBusy)return;
      error.hidden=true;
      setBusy(form,true,'Снимаем бронь…');
      try{
        await S.cancel(item.id,pin?pin.value:'');
        setBusy(form,false);dialog.close();render();
        toast('Бронь снята. Подарок снова свободен.');
      }catch(err){
        setBusy(form,false);
        error.textContent=err.message || 'Не удалось снять бронь.';
        error.hidden=false;render();
      }
    });
    openDialog(form);
  }

  function setBusy(form,busy,label){
    modalBusy=busy;
    const submit=form.querySelector('[type="submit"]');
    if(submit){
      if(busy){submit.dataset.original=submit.textContent;submit.textContent=label;}
      else if(submit.dataset.original)submit.textContent=submit.dataset.original;
    }
    form.querySelectorAll('button,input').forEach(n=>n.disabled=busy);
    $('#close-dialog').disabled=busy;
  }

  $('#close-dialog').addEventListener('click',closeDialog);
  dialog.addEventListener('cancel',e=>{if(modalBusy)e.preventDefault();});
  dialog.addEventListener('click',e=>{
    if(e.target===dialog){
      const rect=dialog.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)closeDialog();
    }
  });
  $('#hide-taken').addEventListener('change',e=>{hideTaken=e.target.checked;render();});
  $('#share').addEventListener('click',async()=>{
    const url=location.href.split('#')[0];
    try{
      if(navigator.share){await navigator.share({title:document.title,url});return;}
      await navigator.clipboard.writeText(url);
      toast('Ссылка скопирована.');
    }catch(e){
      if(e.name==='AbortError')return;
      try{await navigator.clipboard.writeText(url);toast('Ссылка скопирована.');}
      catch(_){window.prompt('Скопируйте ссылку на вишлист',url);}
    }
  });

  renderFilters();
  S.subscribe(render);
  render();
  S.start();
  setTimeout(render,6100);
})();
