const API_URL = "https://script.google.com/macros/s/AKfycbzGYniSg2__MHVGHuTilG0dS01KKwNo9M9vzZnzgguBGxGT84yMJkEdwqvwxa-jg_Uehg/exec";
const PREDEFINED_ITEMS = [
    "Monitor",
    "System Unit",
    "Mouse",
    "Keyboard",
    "Headset",
    "AVR/Extension"
];

let allData = [];
let inspectionData = {};
let editingData = null;
let deletingData = null;
let currentInspectingWS = null;

function getWorkstationItemsFromRow(row) {
    const META_KEYS = new Set(['Room', 'Workstation', 'Date', 'Inspector', 'IP', 'Remarks']);
    return Object.keys(row)
        .filter(k => !META_KEYS.has(k))
        .map(k => row[k])
        .filter(v => v && String(v).trim());
}

// helper to format today as YYYY-MM-DD
function todayDate() {
    return new Date().toISOString().split('T')[0];
}

document.addEventListener('DOMContentLoaded', () => {
    loadData();
    initItemInputs();
});

/* ── ITEM INPUTS ── */
function makeItemRow(value = '') {
    const div = document.createElement('div');
    div.className = 'item-row';
    div.innerHTML = `
        <select onchange="syncItemSelect(this)">
            <option value="">— Predefined —</option>
            ${PREDEFINED_ITEMS.map(p => `<option value="${p}"${value===p?' selected':''}>${p}</option>`).join('')}
        </select>
        <input type="text" class="custom-item" placeholder="or type custom…" value="${value}">
        <button type="button" class="btn-icon" title="Remove">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>`;
    
    // Add event listener to the remove button
    const removeBtn = div.querySelector('.btn-icon');
    removeBtn.addEventListener('click', () => {
        div.remove();
    });
    
    return div;
}

function syncItemSelect(sel) {
    if (sel.value) sel.closest('.item-row').querySelector('.custom-item').value = sel.value;
}

function initItemInputs() {
    const list = document.getElementById('itemsList');
    list.innerHTML = '';
    PREDEFINED_ITEMS.forEach(item => list.appendChild(makeItemRow(item)));
}

function addItemInput() {
    document.getElementById('itemsList').appendChild(makeItemRow());
}

function addEditItemInput() {
    document.getElementById('editItemsList').appendChild(makeItemRow());
}

function getItemsFromList(listId) {
    return Array.from(document.getElementById(listId).querySelectorAll('.custom-item'))
        .map(i => i.value.trim())
        .filter(Boolean);
}

/* ── FORM SUBMIT ── */
function handleFormSubmit() {
    const room = document.getElementById('room').value.toUpperCase().trim();
    const ws = String(document.getElementById('workstation').value).padStart(2, '0');
    const ip = (document.getElementById('workstationIP')?.value || '').trim();
    const items = getItemsFromList('itemsList');

    if (!room || !ws || ws === '00' || !ip || items.length === 0) {
        showToast('Fill in all required fields', 'error'); 
        return;
    }

    // Check if exists in normalized allData
    const exists = allData.some(d => d.Room === room && d.Workstation === ws);
    
    if (exists) {
        showToast('Workstation already exists — use Edit', 'error'); 
        return;
    }

    // Enforce unique IP across all workstations
    const ipTaken = allData.some(d => String(d.IP || '').trim() === ip);
    if (ipTaken) {
        showToast('IP address already used — choose another', 'error');
        return;
    }

    fetch(API_URL, { 
        method: 'POST', 
        body: JSON.stringify({ action:'add', room, workstation:ws, ip, items }) 
    })
        .then(r => r.json())
        .then(d => {
            if (d.success) {
                showToast('Workstation saved ✓', 'success');
                document.getElementById('room').value = '';
                document.getElementById('workstation').value = '';
                const ipEl = document.getElementById('workstationIP');
                if (ipEl) ipEl.value = '';
                initItemInputs();
                setTimeout(loadData, 500);
            } else {
                showToast(d.error || 'Save failed', 'error');
            }
        })
        .catch(e => showToast('Error: ' + e.message, 'error'));
}

/* ── LOAD DATA ── */
function loadData() {
    document.getElementById('dataList').innerHTML = `<div class="loading-state"><div class="spinner"></div>Loading…</div>`;
    fetch(API_URL, { method:'POST', body: JSON.stringify({ action:'get' }) })
        .then(r => r.text()).then(text => {
            console.log('Raw response:', text);
            try {
                let data = JSON.parse(text);
                console.log('Parsed data:', data);
                // Filter out empty rows
                data = data.filter(d => d.Room && d.Workstation);
                
                // Normalize and store in allData
                allData = data.map(d => ({
                    ...d,
                    Room: String(d.Room).toUpperCase().trim(),
                    Workstation: String(d.Workstation).padStart(2, '0').trim()
                }));
                
                console.log('Normalized data:', allData);

                // update room dropdown now that we have data
                populateRoomFilter();
                renderData(allData);

                // if the get response already contains inspection metadata (Date/Inspector/IP), populate it
                allData.forEach(d => {
                    const hasMeta = d.Date || d.Inspector || d.IP;
                    if (hasMeta) {
                        const key = d.Room + d.Workstation;
                        inspectionData[key] = {
                            items: [],
                            date: d.Date || '',
                            inspector: d.Inspector || '',
                            ip: d.IP || ''
                        };
                    }
                });

                // after loading registrations, fetch inspections in case they live separately
                loadInspectionData();
            } catch(err) {
                console.error('Parse error:', err);
                document.getElementById('dataList').innerHTML = `<div class="loading-state" style="color:var(--red)">Error parsing data: ${err.message}</div>`;
            }
        }).catch(e => {
            console.error('Fetch error:', e);
            document.getElementById('dataList').innerHTML = `<div class="loading-state" style="color:var(--red)">Failed to load data: ${e.message}</div>`;
        });
}

function populateRoomFilter() {
    const sel = document.getElementById('roomFilter');
    if (!sel) return;
    const rooms = [...new Set(allData.map(d => d.Room))].sort();
    sel.innerHTML = '<option value="">All rooms</option>' +
        rooms.map(r => `<option value="${r}">Room ${r}</option>`).join('');
}

function loadInspectionData() {
    fetch(API_URL, { method:'POST', body: JSON.stringify({ action:'getInspections' }) })
        .then(r => r.json())
        .then(data => {
            // expect array of {room, workstation, items, date, inspector, ip}
            inspectionData = {};
            data.forEach(rec => {
                // normalize statuses to lowercase
                if (Array.isArray(rec.items)) {
                    rec.items = rec.items.map(i => ({
                        ...i,
                        status: String(i.status || '').toLowerCase()
                    }));
                }
                const key = String(rec.room).toUpperCase().trim() + String(rec.workstation).padStart(2,'0');
                inspectionData[key] = rec;
            });
            renderData(allData);
        })
        .catch(e => console.error('Inspection load error', e));
}

function filterData() {
    const room = document.getElementById('roomFilter').value;
    if (room) {
        renderData(allData.filter(d => d.Room === room));
    } else {
        renderData(allData);
    }
}

function renderData(data) {
    const list = document.getElementById('dataList');
    document.getElementById('countBadge').textContent = data.length;

    if (!data.length) {
        list.innerHTML = `<div class="empty-state"><div class="empty-icon">⬚</div><p>No workstations found</p></div>`;
        return;
    }

    // Data is already normalized, just sort it
    const sorted = [...data].sort((a,b) => a.Room !== b.Room ? a.Room.localeCompare(b.Room) : parseInt(a.Workstation)-parseInt(b.Workstation));

    // Group by room
    const rooms = {};
    sorted.forEach(d => { if (!rooms[d.Room]) rooms[d.Room] = []; rooms[d.Room].push(d); });

    list.innerHTML = Object.entries(rooms).map(([room, stations]) => `
        <div class="room-group">
            <div class="room-header">Room ${room}</div>
            ${stations.map(row => {
                const items = getWorkstationItemsFromRow(row);
                const wsKey = row.Room + row.Workstation;
                const wsInspection = inspectionData[wsKey];
                return `
                <div class="ws-item" onclick="openInspectionModal('${row.Room}','${row.Workstation}')" style="cursor:pointer">
                    <div class="ws-item-inner">
                        <div class="ws-tag">${row.Room}${row.Workstation}</div>
                        <div class="ws-items-wrap">
                            ${items.length ? items.map(i => {
                                const itemInspection = wsInspection ? wsInspection.items.find(ins => ins.name === i) : null;
                                const statusClass = itemInspection ? `status-${itemInspection.status.toLowerCase().replace(/ /g,'-')}` : '';
                                return `<span class="ws-chip ${statusClass}">${i}</span>`;
                            }).join('') : '<span class="ws-chip" style="opacity:.4">—</span>'}
                        </div>
                        <div class="ws-actions" onclick="event.stopPropagation()">
                            <button class="btn-ws edit" onclick="openEditModal('${row.Room}','${row.Workstation}')">Edit</button>
                            <button class="btn-ws del" onclick="openDeleteModal('${row.Room}','${row.Workstation}')">Del</button>
                        </div>
                    </div>
                </div>`;
            }).join('')}
        </div>`).join('');
}

/* ── EDIT ── */
function openEditModal(room, workstation) {
    // Find exact match in already-normalized allData
    const data = allData.find(d => d.Room === room && d.Workstation === workstation);
    
    if (!data) {
        showToast('Workstation not found', 'error');
        console.error('Workstation not found:', room, workstation);
        console.log('Available data:', allData);
        return;
    }
    
    editingData = data;
    document.getElementById('editRoom').value = room;
    document.getElementById('editWorkstation').value = workstation;
    const ipEl = document.getElementById('editIP');
    if (ipEl) ipEl.value = (data.IP || '').toString().trim();

    const editList = document.getElementById('editItemsList');
    editList.innerHTML = '';
    const items = getWorkstationItemsFromRow(data);
    items.forEach(item => editList.appendChild(makeItemRow(item)));

    document.getElementById('editOverlay').classList.add('show');
}

function closeEditModal() {
    document.getElementById('editOverlay').classList.remove('show');
    editingData = null;
}

function handleEditSubmit() {
    const items = getItemsFromList('editItemsList');
    const ip = (document.getElementById('editIP')?.value || '').trim();

    if (!ip) {
        showToast('IP address required', 'error');
        return;
    }
    if (!items.length) { 
        showToast('Add at least one item', 'error'); 
        return; 
    }

    // Enforce unique IP across all workstations (excluding current)
    const currentKey = (editingData?.Room || '') + (editingData?.Workstation || '');
    const ipTaken = allData.some(d => {
        const key = String(d.Room || '') + String(d.Workstation || '');
        if (key === currentKey) return false;
        return String(d.IP || '').trim() === ip;
    });
    if (ipTaken) {
        showToast('IP address already used — choose another', 'error');
        return;
    }

    fetch(API_URL, { 
        method:'POST', 
        body: JSON.stringify({ 
            action:'update', 
            room: editingData.Room,
            workstation: editingData.Workstation, 
            ip,
            items 
        }) 
    })
        .then(r => r.json())
        .then(d => {
            if (d.success) { 
                showToast('Updated ✓', 'success'); 
                closeEditModal(); 
                setTimeout(loadData, 500); 
            }
            else {
                showToast(d.error || 'Update failed', 'error');
            }
        })
        .catch(e => showToast('Error: ' + e.message, 'error'));
}

/* ── DELETE ── */
function openDeleteModal(room, workstation) {
    deletingData = { room, workstation };
    document.getElementById('deleteItemName').textContent = `Room ${room} / ${workstation}`;
    document.getElementById('deleteOverlay').classList.add('show');
}

function closeDeleteModal() {
    document.getElementById('deleteOverlay').classList.remove('show');
    deletingData = null;
}

function confirmDelete() {
    if (!deletingData) return;
    fetch(API_URL, { 
        method:'POST', 
        body: JSON.stringify({ 
            action:'delete', 
            room: deletingData.room,
            workstation: deletingData.workstation 
        }) 
    })
        .then(r => r.json())
        .then(d => {
            if (d.success) { 
                showToast('Deleted ✓', 'success'); 
                closeDeleteModal(); 
                setTimeout(loadData, 500); 
            }
            else {
                showToast(d.error || 'Delete failed', 'error');
            }
        })
        .catch(e => showToast('Error: ' + e.message, 'error'));
}

/* ── TOAST ── */
let toastTimer;
function showToast(msg, type = 'success') {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = `show ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('show'); }, 3000);
}

/* ── INSPECTION ── */
function openInspectionModal(room, workstation) {
    const data = allData.find(d => d.Room === room && d.Workstation === workstation);
    if (!data) return;
    
    currentInspectingWS = { room, workstation };
    const wsKey = room + workstation;
    const wsInspection = inspectionData[wsKey] || { items: [], date: '', inspector: '', ip: '', remarks: '' };
    
    document.getElementById('inspectWSTitle').textContent = `Room ${room} / ${workstation}`;
    
    // populate metadata inputs
    const dateInput = document.getElementById('inspectDateInput');
    const inspectorInput = document.getElementById('inspectInspectorInput');
    const ipInput = document.getElementById('inspectIPInput');
    const remarksInput = document.getElementById('inspectRemarksInput');
    dateInput.value = wsInspection.date || todayDate();
    inspectorInput.value = wsInspection.inspector || '';
    const registeredIp = (data.IP || '').toString().trim();
    ipInput.value = (wsInspection.ip || '').trim() || registeredIp;
    remarksInput.value = wsInspection.remarks || '';
    
    const items = getWorkstationItemsFromRow(data);
    
    const list = document.getElementById('inspectionItemsList');
    list.innerHTML = '';
    items.forEach(item => {
        const itemInsp = wsInspection.items.find(i => i.name === item) || { name: item, status: '' };
        const div = document.createElement('div');
        div.className = 'inspection-item-row';
        div.innerHTML = `
            <div class="item-name">${item}</div>
            <select class="item-status" data-item="${item}" required>
                <option value="">Status</option>
                <option value="good" ${itemInsp.status === 'good' ? 'selected' : ''}>Good</option>
                <option value="for repair" ${itemInsp.status === 'for repair' ? 'selected' : ''}>For Repair</option>
                <option value="need replacement" ${itemInsp.status === 'need replacement' ? 'selected' : ''}>Need Replacement</option>
                <option value="n/a" ${itemInsp.status === 'n/a' ? 'selected' : ''}>N/A</option>
            </select>
        `;
        list.appendChild(div);
        
        // attach color logic for status changes
        const sel = div.querySelector('.item-status');
        const updateClass = () => {
            div.classList.remove('status-good','status-for-repair','status-need-replacement','status-n-a');
            if (sel.value) {
                div.classList.add(`status-${sel.value.replace(/ /g,'-')}`);
            }
        };
        sel.addEventListener('change', updateClass);
        updateClass();
    });
    
    document.getElementById('inspectionOverlay').classList.add('show');
}

function closeInspectionModal() {
    document.getElementById('inspectionOverlay').classList.remove('show');
    currentInspectingWS = null;
}

function handleQuickInspection() {
    // Fill all statuses as "good" and set remarks, then submit (still validated)
    document.querySelectorAll('.inspection-item-row .item-status').forEach(sel => {
        sel.value = 'good';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const remarksInput = document.getElementById('inspectRemarksInput');
    if (remarksInput) remarksInput.value = 'All working';
    handleInspectionSubmit();
}

function handleInspectionSubmit() {
    if (!currentInspectingWS) return;
    
    const { room, workstation } = currentInspectingWS;
    const items = Array.from(document.querySelectorAll('.inspection-item-row')).map(row => {
        const name = row.querySelector('.item-name').textContent;
        const status = row.querySelector('.item-status').value;
        return { name, status };
    });
    
    if (items.some(i => !i.status)) {
        showToast('Fill in all statuses', 'error');
        return;
    }
    
    const date = (document.getElementById('inspectDateInput').value || '').trim();
    const inspector = (document.getElementById('inspectInspectorInput').value || '').trim();
    const ip = (document.getElementById('inspectIPInput').value || '').trim();
    const remarks = document.getElementById('inspectRemarksInput').value.trim();
    
    if (!date) {
        showToast('Date required', 'error');
        return;
    }
    
    if (!inspector) {
        showToast('Inspector name required', 'error');
        return;
    }
    
    if (!ip) {
        showToast('IP address required', 'error');
        return;
    }
    
    fetch(API_URL, {
        method: 'POST',
        body: JSON.stringify({ action: 'inspect', room, workstation, date, inspector, ip, items, remarks })
    })
        .then(r => r.json())
        .then(d => {
            if (d.success) {
                const wsKey = room + workstation;
                inspectionData[wsKey] = { items, date, inspector, ip, remarks };
                showToast('Inspection saved ✓', 'success');
                closeInspectionModal();
                renderData(allData);
            } else {
                showToast(d.error || 'Save failed', 'error');
            }
        })
        .catch(e => showToast('Error: ' + e.message, 'error'));
}
