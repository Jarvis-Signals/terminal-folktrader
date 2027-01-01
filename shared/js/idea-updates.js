// Gambar tambahan & update lanjutan per Mapping Idea
// Data: global_ideas/{ideaId}/updates/{autoId}
//   { kind: 'gallery' | 'update', note, imageDataUrl, createdAtMs, idx, groupId }
import { ensureFirestore, getGlobalIdeasCollectionName } from './mapping-idea-firebase.js';
import { showConfirmDialog } from './confirm-dialog.js';

const MAX_IMAGES = 6; // per sekali simpan (batch Firestore maks 10 MiB)
const MAX_DOC_BYTES = 1048576 - 4096; // batas dokumen Firestore 1 MiB dikurangi margin overhead
const MAX_IMAGE_DATA_URL_BYTES = 950000; // selaras dengan firestore.rules: data.imageDataUrl.size() <= 950000
const MAX_BATCH_BYTES = Math.floor(9.5 * 1024 * 1024); // batas batch 10 MiB dikurangi margin overhead
const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const byteLength = (str) => {
  const s = String(str || '');
  return textEncoder ? textEncoder.encode(s).length : new Blob([s]).size;
};
let active = { key: '', box: null, gallery: null, stop: null, resetPicker: null, retry: null };

// Teks selalu lewat textContent (aman dari XSS)
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};

const colRef = (sdk, db, ideaId) =>
  sdk.collection(db, getGlobalIdeasCollectionName(), String(ideaId), 'updates');

const hasImage = (row) => String(row.imageDataUrl || '').startsWith('data:image/');

// Tanpa createdAtMs yang valid: kosongkan (hindari "Invalid Date")
const formatTime = (ms) => {
  const date = new Date(Number(ms) || NaN);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('id-ID');
};

// Gambar dari clipboard: sebagian sumber hanya mengisi items, bukan files
export const clipboardImages = (data) => {
  const fromItems = [...(data?.items || [])]
    .filter((i) => i.type.startsWith('image/'))
    .map((i) => i.getAsFile())
    .filter(Boolean);
  return fromItems.length ? fromItems : [...(data?.files || [])].filter((f) => f.type.startsWith('image/'));
};

// Simpan atomik: 1 gambar = 1 dokumen, catatan menempel di dokumen pertama
async function writeEntries(ideaId, kind, note, images) {
  const imgArr = Array.isArray(images) ? images : [];
  const list = imgArr.length ? imgArr : [''];
  const baseOverhead = byteLength(String(ideaId)) + byteLength(kind) + 512;
  let totalBytes = 0;

  for (let idx = 0; idx < list.length; idx++) {
    const imageDataUrl = String(list[idx] || '');
    const noteText = idx ? '' : String(note || '');
    if (imageDataUrl.length > MAX_IMAGE_DATA_URL_BYTES) {
      const err = new Error(`Gambar ke-${idx + 1} melebihi batas 950 KB pada rules Firestore. Kurangi ukuran/kualitas gambar.`);
      err.isValidationError = true;
      throw err;
    }
    const docBytes = byteLength(imageDataUrl) + byteLength(noteText) + baseOverhead;
    if (docBytes > MAX_DOC_BYTES) {
      const err = new Error(`Gambar ke-${idx + 1} melebihi batas 1 MiB Firestore. Kurangi ukuran/kualitas gambar.`);
      err.isValidationError = true;
      throw err;
    }
    totalBytes += docBytes;
  }

  if (totalBytes > MAX_BATCH_BYTES) {
    const mb = (totalBytes / (1024 * 1024)).toFixed(1);
    const err = new Error(`Total ukuran (${mb} MiB) melebihi batas batch Firestore. Kurangi jumlah gambar.`);
    err.isValidationError = true;
    throw err;
  }

  const { sdk, db } = await ensureFirestore();
  const col = colRef(sdk, db, ideaId);
  const batch = sdk.writeBatch(db);
  const createdAtMs = Date.now();
  const groupId = sdk.doc(col).id; // penanda unik per sekali simpan
  list.forEach((imageDataUrl, idx) =>
    batch.set(sdk.doc(col), { kind, note: idx ? '' : note, imageDataUrl, createdAtMs, idx, groupId }));
  await batch.commit();
}

// Gambar tambahan dari Compose; gagal di sini tidak menggagalkan ide
export async function saveGallery(ideaId, images, toast) {
  if (!images?.length) return;
  try {
    await writeEntries(ideaId, 'gallery', '', images);
  } catch (err) {
    console.warn('Gallery:', err);
    toast?.(
      err?.isValidationError
        ? `Ide tersimpan, tapi gagal: ${err.message}`
        : 'Ide tersimpan, tapi gambar tambahan gagal. Ulangi lewat Edit.'
    );
  }
}

// Pemilih banyak gambar: dipakai di Compose dan form Update
export function createImagePicker({ compress, toast, onBusyChange }) {
  let images = [];
  let queue = Promise.resolve();
  let pending = 0;
  let generation = 0;
  let locked = false; // true selama form menyimpan
  let wasBusy = false;

  const count = el('span', { className: 'mi-iu-picker-count', textContent: `0 / ${MAX_IMAGES}` });
  count.setAttribute('aria-live', 'polite');

  const input = el('input', {
    className: 'mi-iu-picker-input',
    type: 'file',
    accept: 'image/*',
    multiple: true
  });
  const pickBtn = el('label', { className: 'mi-iu-picker-btn' },
    el('span', { textContent: '+ Pilih Gambar' }),
    input
  );
  const hint = el('p', {
    className: 'mi-iu-picker-hint',
    textContent: `Pilih, seret, atau paste hingga ${MAX_IMAGES} gambar tambahan.`
  });
  const thumbs = el('div', { className: 'mi-iu-thumbs', hidden: true });
  const node = el('div', { className: 'mi-iu-picker' },
    el('div', { className: 'mi-iu-picker-head' },
      el('div', { className: 'mi-iu-picker-title-wrap' },
        el('span', { className: 'mi-iu-picker-title', textContent: 'Gambar tambahan' }),
        count
      ),
      pickBtn
    ),
    hint,
    thumbs
  );

  const syncUI = () => {
    const isFull = images.length + pending >= MAX_IMAGES; // yang masih antre ikut memakai slot
    count.textContent = `${images.length} / ${MAX_IMAGES}`;
    count.classList.toggle('is-full', images.length >= MAX_IMAGES);
    input.disabled = isFull || locked;
    pickBtn.classList.toggle('is-disabled', isFull || locked);
    pickBtn.setAttribute('aria-disabled', isFull || locked ? 'true' : 'false');
    thumbs.querySelectorAll('button').forEach((b) => { b.disabled = locked; });
    thumbs.hidden = images.length === 0;
    hint.classList.toggle('is-busy', pending > 0);
    if (pending > 0) {
      hint.textContent = `Memproses ${pending} gambar...`;
    } else if (isFull) {
      hint.textContent = `Batas ${MAX_IMAGES} gambar tambahan tercapai. Hapus salah satu untuk mengganti.`;
    } else {
      hint.textContent = `Pilih, seret, atau paste hingga ${MAX_IMAGES} gambar tambahan.`;
    }
    if (wasBusy !== pending > 0) {
      wasBusy = pending > 0;
      onBusyChange?.();
    }
  };

  const draw = () => {
    thumbs.replaceChildren(...images.map((src, i) => {
      const remove = el('button', {
        type: 'button',
        className: 'mi-iu-thumb-remove',
        textContent: '✕',
        title: `Hapus gambar ${i + 1}`
      });
      remove.setAttribute('aria-label', `Hapus gambar ${i + 1}`);
      remove.onclick = () => {
        images.splice(i, 1);
        draw();
        syncUI();
      };
      return el('div', { className: 'mi-iu-thumb' },
        el('img', { src, alt: `Gambar ${i + 1}` }),
        remove
      );
    }));
  };

  // Kompres berurutan agar urutan gambar tetap sesuai pilihan
  const add = (files) => {
    const gen = generation;
    const validFiles = [...(files || [])].filter((f) => f.type.startsWith('image/'));
    if (!validFiles.length) return;
    if (locked) return toast?.('Tunggu, update sedang disimpan');
    const accepted = validFiles.slice(0, Math.max(0, MAX_IMAGES - images.length - pending));
    for (const file of accepted) {
      pending++;
      syncUI();
      queue = queue.then(async () => {
        try {
          if (gen !== generation) return;
          const { dataUrl } = await compress(file);
          if (gen !== generation) return;
          images.push(dataUrl);
          draw();
        } catch (err) {
          if (gen === generation) toast?.(err.message);
        } finally {
          if (gen === generation) {
            pending = Math.max(0, pending - 1);
            syncUI();
          }
        }
      });
    }
    // Satu toast saja, setelah antrean selesai agar tidak tertimpa toast kompresi
    if (accepted.length < validFiles.length) {
      queue = queue.then(() => {
        if (gen === generation) toast?.(`Maksimal ${MAX_IMAGES} gambar tambahan`);
      });
    }
  };

  input.onchange = () => {
    add(input.files);
    input.value = '';
  };

  ['dragenter', 'dragover'].forEach((evt) => {
    node.addEventListener(evt, (e) => {
      // preventDefault juga saat penuh, agar browser tidak membuka file yang dijatuhkan
      e.preventDefault();
      e.stopPropagation();
      node.classList.toggle('is-dragover', images.length + pending < MAX_IMAGES && !locked);
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    node.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Pindah antar elemen anak bukan berarti keluar dari picker (cegah kedip)
      if (evt === 'dragleave' && node.contains(e.relatedTarget)) return;
      node.classList.remove('is-dragover');
    });
  });
  node.addEventListener('drop', (e) => {
    add(e.dataTransfer?.files);
  });

  syncUI();

  return {
    node,
    add,
    get: () => [...images],
    busy: () => pending > 0,
    setLocked: (value) => {
      locked = value;
      syncUI();
    },
    reset: () => {
      generation++;
      pending = 0;
      images = [];
      input.value = '';
      node.classList.remove('is-dragover');
      draw();
      syncUI();
    }
  };
}

// Bersihkan listener realtime, antrean picker, dan node saat keluar dari detail view
export function unmountIdeaUpdates() {
  active.stop?.();
  active.resetPicker?.();
  active.box?.remove();
  active.gallery?.remove();
  active = { key: '', box: null, gallery: null, stop: null, resetPicker: null, retry: null };
}

// Pesan gagal + "Coba lagi"; render ulang ide yang sama juga mencoba lagi
function showError(ctx, retry) {
  const btn = el('button', { type: 'button', className: 'mi-detail-action-btn', textContent: 'Coba lagi' });
  const notice = el('div', { className: 'mi-iu-media mi-iu-error' },
    el('p', { className: 'mi-iu-note', textContent: 'Gagal memuat update. Periksa koneksi.' }),
    btn);
  notice.setAttribute('role', 'alert');
  ctx.retry = () => {
    ctx.retry = null;
    notice.remove();
    retry();
  };
  btn.onclick = () => ctx.retry?.();
  ctx.box.querySelectorAll('.mi-iu-error').forEach((n) => n.remove());
  ctx.box.prepend(notice);
  ctx.box.hidden = false;
}

// Dipanggil tiap detail view dirender; node dipakai ulang agar draft tidak hilang
export function mountIdeaUpdates(host, ideaId, opts = {}) {
  if (!host || !ideaId) {
    unmountIdeaUpdates();
    return;
  }
  const key = `${ideaId}|${Boolean(opts.canEdit)}`;
  if (active.key !== key) {
    active.stop?.();
    active.resetPicker?.();
    active.box?.remove();
    active.gallery?.remove();
    const box = el('div', { className: 'mi-iu-updates', hidden: true });
    const gallery = el('div', { className: 'mi-iu-gallery' });
    active = { key, box, gallery, stop: null, resetPicker: null, retry: null };
    build(active, String(ideaId), opts).catch((err) => console.warn('Idea updates:', err));
  } else {
    active.retry?.();
  }
  host.querySelector('.mi-tl-body')?.append(active.gallery); // di bawah Analisa Utama
  host.append(active.box);
}

async function build(ctx, ideaId, opts) {
  const { canEdit, compress, zoom, toast } = opts;
  const list = el('div', { className: 'mi-iu-list' });
  ctx.box.append(list);

  let firebase;
  try {
    firebase = await ensureFirestore();
  } catch (err) {
    console.warn('Idea updates:', err);
    if (ctx === active) {
      showError(ctx, () => {
        ctx.box.replaceChildren();
        ctx.box.hidden = true;
        build(ctx, ideaId, opts).catch((e) => console.warn('Idea updates:', e));
      });
    }
    return;
  }
  if (ctx !== active) return; // user sudah pindah ide
  const { sdk, db } = firebase;
  const col = colRef(sdk, db, ideaId);

  const picture = (row) => {
    if (!hasImage(row)) return '';
    const img = el('img', { src: row.imageDataUrl, alt: 'Chart', className: 'mi-iu-img' });
    img.onclick = () => zoom?.(row.imageDataUrl, row.note || 'Chart', img);
    return img;
  };

  const remover = (label, rows) => {
    if (!canEdit) return '';
    const btn = el('button', {
      type: 'button',
      className: 'mi-action-btn mi-action-btn--danger',
      textContent: label
    });
    btn.onclick = async () => {
      if (btn.disabled) return;
      const ok = await showConfirmDialog({
        title: 'Konfirmasi Hapus',
        message: `${label}?`,
        confirmText: 'Hapus',
        danger: true
      });
      if (!ok || btn.disabled) return;
      btn.disabled = true; // cegah batch hapus terkirim dua kali
      const batch = sdk.writeBatch(db);
      rows.forEach((r) => batch.delete(r.ref));
      batch.commit().catch((err) => {
        console.warn('Idea updates (hapus):', err);
        btn.disabled = false;
        toast?.('Gagal menghapus');
      });
    };
    return el('div', { className: 'mi-iu-actions' }, btn);
  };

  const updateItem = (rows) => {
    const body = el('div', { className: 'mi-tl-body' },
      el('div', { className: 'mi-tl-head' },
        el('span', { className: 'mi-tl-label is-update', textContent: 'Update' }),
        el('time', { className: 'mi-tl-time', textContent: formatTime(rows[0].createdAtMs) })));
    if (rows[0].note) body.append(el('p', { className: 'mi-iu-note', textContent: rows[0].note }));
    body.append(...rows.map(picture), remover('Hapus update', rows));
    return el('div', { className: 'mi-tl-item' },
      el('div', { className: 'mi-tl-rail' }, el('span', { className: 'mi-tl-dot is-update' })), body);
  };

  // Realtime, urut dari yang terlama
  const listen = () => {
    ctx.stop?.();
    ctx.stop = sdk.onSnapshot(
      sdk.query(col, sdk.orderBy('createdAtMs')),
      (qs) => {
        if (ctx !== active) return;
        const rows = qs.docs
          .map((s) => ({ ...s.data(), ref: s.ref }))
          .sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0) || (a.idx || 0) - (b.idx || 0));
        ctx.gallery.replaceChildren(...rows
          .filter((r) => r.kind === 'gallery' && hasImage(r))
          .map((r) => el('div', { className: 'mi-iu-media' }, picture(r), remover('Hapus gambar', [r]))));
        // Satu kali simpan = satu entri (data lama tanpa groupId: createdAtMs sama)
        const groups = new Map();
        rows.filter((r) => r.kind !== 'gallery').forEach((r) => {
          const id = r.groupId || r.createdAtMs || r.ref;
          groups.set(id, [...(groups.get(id) || []), r]);
        });
        list.replaceChildren(...[...groups.values()].map(updateItem));
        ctx.box.hidden = !groups.size && !canEdit;
      },
      (err) => {
        console.warn('Idea updates:', err);
        // Listener mati setelah error: pasang ulang saja, draft form tetap utuh
        if (ctx === active) showError(ctx, listen);
      }
    );
  };
  listen();

  if (!canEdit) return;

  // Form khusus Admin: catatan + banyak gambar (pilih file, seret, atau paste)
  const picker = createImagePicker({ compress, toast });
  ctx.resetPicker = () => picker.reset();
  const note = el('textarea', {
    className: 'mi-note-textarea',
    rows: 3,
    maxLength: 1000,
    placeholder: 'Catatan update (bisa paste gambar di sini)'
  });
  const save = el('button', { type: 'submit', className: 'mi-publish-btn', textContent: 'Tambah Update' });
  const form = el('form', { className: 'mi-iu-form' },
    note,
    picker.node,
    el('div', { className: 'mi-iu-form-foot' }, save)
  );

  // Paste gambar di mana saja dalam form (catatan maupun area gambar)
  form.onpaste = (e) => {
    const files = clipboardImages(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    picker.add(files);
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (save.disabled) return;
    if (picker.busy()) return toast?.('Tunggu gambar selesai diproses');
    const images = picker.get();
    if (!note.value.trim() && !images.length) return toast?.('Isi catatan atau gambar dulu');
    // Kunci input selama upload, agar ketikan/gambar baru tidak ikut terhapus
    save.disabled = note.readOnly = true;
    picker.setLocked(true);
    try {
      await writeEntries(ideaId, 'update', note.value.trim(), images);
      if (ctx === active) {
        note.value = '';
        picker.reset();
      }
      toast?.('Update ditambahkan');
    } catch (err) {
      console.warn('Idea updates (simpan):', err);
      toast?.(err?.isValidationError ? err.message : 'Gagal menyimpan. Cek rules & login Admin');
    } finally {
      if (ctx === active) {
        save.disabled = note.readOnly = false;
        picker.setLocked(false);
      }
    }
  };
  ctx.box.append(form);
  ctx.box.hidden = false;
}
