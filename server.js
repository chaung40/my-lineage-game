const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const WORLD_SIZE = 2000;
const TOWN_CENTER = { x: 450, y: 450 };
const TOWN_RADIUS = 220;

const players = {};
let monsters = [];
let groundItems = [];
let projectiles = [];
let monsterIdCounter = 1;
let itemIdCounter = 1;

const CLASSES = {
  knight: { label: '騎士', hp: 150, mp: 25,  atk: 16, range: 45,  speed: 3.6, color: '#cc3333', weapon: '雙手巨劍', str: 16, dex: 12, int: 8,  con: 14 },
  mage:   { label: '法師', hp: 90,  mp: 130, atk: 8,  range: 145, speed: 3.4, color: '#3388ff', weapon: '瑪那魔杖', str: 8,  dex: 10, int: 18, con: 12 },
  elf:    { label: '妖精', hp: 110, mp: 70,  atk: 13, range: 185, speed: 3.9, color: '#33bb55', weapon: '精靈長弓', str: 11, dex: 18, int: 12, con: 12 }
};

const MONSTER_TYPES = [
  { name: '史萊姆',   maxHp: 60,   atk: 5,  exp: 20,  color: '#44ccff', radius: 14, isBoss: false },
  { name: '妖魔鬥士', maxHp: 130,  atk: 11, exp: 45,  color: '#ff8844', radius: 17, isBoss: false },
  { name: '骷髏警衛', maxHp: 220,  atk: 18, exp: 85,  color: '#dddddd', radius: 19, isBoss: false },
  { name: '食屍鬼',   maxHp: 340,  atk: 26, exp: 140, color: '#88aa44', radius: 21, isBoss: false }
];

function maintainMonsters() {
  while (monsters.filter(m => !m.isBoss).length < 32) {
    let mx, my;
    do {
      mx = 80 + Math.random() * (WORLD_SIZE - 160);
      my = 80 + Math.random() * (WORLD_SIZE - 160);
    } while (Math.hypot(mx - TOWN_CENTER.x, my - TOWN_CENTER.y) < TOWN_RADIUS + 60);

    const t = MONSTER_TYPES[Math.floor(Math.random() * MONSTER_TYPES.length)];
    monsters.push({
      id: monsterIdCounter++,
      ...t,
      hp: t.maxHp,
      x: mx, y: my,
      stunTimer: 0
    });
  }

  if (!monsters.some(m => m.isBoss)) {
    monsters.push({
      id: monsterIdCounter++,
      name: '【世界王】深淵炎魔',
      maxHp: 2500, hp: 2500,
      atk: 45, exp: 1200,
      color: '#aa22ff', radius: 34,
      x: 1650, y: 1650,
      stunTimer: 0, isBoss: true
    });
  }
}
maintainMonsters();

function spawnDrops(x, y, isBoss = false) {
  const dropCount = isBoss ? 8 : 1;
  for (let i = 0; i < dropCount; i++) {
    const goldAmt = isBoss ? (150 + Math.floor(Math.random() * 200)) : (20 + Math.floor(Math.random() * 45));
    groundItems.push({
      id: itemIdCounter++, type: 'gold', name: `${goldAmt} 金幣`, amount: goldAmt,
      x: x + (Math.random() * 50 - 25), y: y + (Math.random() * 50 - 25), color: '#ffd700'
    });

    const roll = Math.random();
    if (isBoss || roll < 0.25) {
      groundItems.push({
        id: itemIdCounter++, type: 'scroll', name: '對武器施法的卷軸', amount: 1,
        x: x + (Math.random() * 60 - 30), y: y + (Math.random() * 60 - 30), color: '#66ccff'
      });
    } else if (roll < 0.55) {
      groundItems.push({
        id: itemIdCounter++, type: 'potion', name: '治癒藥水(紅水)', amount: 1,
        x: x + (Math.random() * 40 - 20), y: y + (Math.random() * 40 - 20), color: '#ff4444'
      });
    } else if (roll < 0.75) {
      groundItems.push({
        id: itemIdCounter++, type: 'haste', name: '自我加速藥水(綠水)', amount: 1,
        x: x + (Math.random() * 40 - 20), y: y + (Math.random() * 40 - 20), color: '#44ff44'
      });
    }
  }
}

io.on('connection', (socket) => {
  socket.on('joinGame', ({ name, job }) => {
    const template = CLASSES[job] || CLASSES.knight;
    const cleanName = (name || '').trim().slice(0, 10) || `勇者_${socket.id.slice(0, 4)}`;

    const spawnX = TOWN_CENTER.x + (Math.random() * 80 - 40);
    const spawnY = TOWN_CENTER.y + (Math.random() * 80 - 40);

    players[socket.id] = {
      id: socket.id,
      name: cleanName,
      job: job,
      jobLabel: template.label,
      color: template.color,
      weaponName: template.weapon,
      x: spawnX, y: spawnY,
      targetX: spawnX, targetY: spawnY,
      baseSpeed: template.speed,
      lv: 1, exp: 0, maxExp: 50,
      hp: template.hp, maxHp: template.hp,
      mp: template.mp, maxMp: template.mp,
      str: template.str, dex: template.dex, int: template.int, con: template.con,
      statPoints: 0,
      baseAtk: template.atk, weaponPlus: 0,
      attackRange: template.range,
      gold: 200,
      bag: { potion: 8, haste: 3, scroll: 1, teleport: 5, home: 3 },
      hasteTimer: 0,
      autoPlay: false,
      chatBubble: '',
      chatTimer: 0,
      targetMonsterId: null,
      targetItemId: null,
      attackCooldown: 0,
      skillCooldown: 0
    };

    socket.emit('joined', socket.id);
    io.emit('chat', { msg: `【系統】[${template.label}] ${cleanName} 降臨於新手村莊！`, color: '#ffd700' });
  });

  // 切換 ATS 自動練功掛機狀態
  socket.on('toggleAuto', () => {
    const p = players[socket.id];
    if (!p) return;
    p.autoPlay = !p.autoPlay;
    socket.emit('chat', {
      msg: p.autoPlay ? '【ATS 內掛】自動狩獵與自動喝水已開啟！' : '【ATS 內掛】已關閉自動掛機。',
      color: p.autoPlay ? '#00ff88' : '#aaaaaa'
    });
  });

  socket.on('sendChat', (text) => {
    const p = players[socket.id];
    if (!p) return;
    const cleanMsg = (text || '').trim().slice(0, 40);
    if (!cleanMsg) return;
    p.chatBubble = cleanMsg;
    p.chatTimer = 150;
    io.emit('chat', { msg: `[${p.name}]: ${cleanMsg}`, color: '#ffffff' });
  });

  socket.on('addStat', (statType) => {
    const p = players[socket.id];
    if (!p || p.statPoints <= 0) return;
    if (!['str', 'dex', 'int', 'con'].includes(statType)) return;

    p.statPoints--;
    p[statType]++;
    if (statType === 'str' && p.job === 'knight') p.baseAtk += 2;
    else if (statType === 'str') p.baseAtk += 1;
    if (statType === 'dex' && p.job === 'elf') p.baseAtk += 2;
    else if (statType === 'dex') p.baseAtk += 1;
    if (statType === 'con') { p.maxHp += 20; p.hp += 20; }
    if (statType === 'int') { p.maxMp += 15; p.mp += 15; }
  });

  socket.on('action', (data) => {
    const p = players[socket.id];
    if (!p) return;
    if (data.type === 'move') {
      p.targetMonsterId = null;
      p.targetItemId = null;
      p.targetX = Math.max(30, Math.min(WORLD_SIZE - 30, data.x));
      p.targetY = Math.max(30, Math.min(WORLD_SIZE - 30, data.y));
    } else if (data.type === 'attack') {
      p.targetItemId = null;
      p.targetMonsterId = data.monsterId;
    } else if (data.type === 'pickup') {
      p.targetMonsterId = null;
      p.targetItemId = data.itemId;
    }
  });

  socket.on('useItem', (itemType) => {
    const p = players[socket.id];
    if (!p) return;
    executeUseItem(p, socket, itemType);
  });

  socket.on('buyItem', (itemType) => {
    const p = players[socket.id];
    if (!p) return;
    const prices = { potion: 15, haste: 40, scroll: 80, teleport: 25, home: 30 };
    const cost = prices[itemType];
    if (!cost || p.gold < cost) return socket.emit('chat', { msg: '金幣不足！', color: '#ff6666' });
    p.gold -= cost;
    p.bag[itemType]++;
  });

  socket.on('castSkill', (slot) => {
    const p = players[socket.id];
    if (!p || p.skillCooldown > 0) return;
    executeCastSkill(p, socket, slot);
  });

  socket.on('disconnect', () => {
    if (players[socket.id]) {
      io.emit('chat', { msg: `【系統】${players[socket.id].name} 離開了遊戲。`, color: '#aaa' });
      delete players[socket.id];
    }
  });
});

function executeUseItem(p, socket, itemType) {
  if (itemType === 'potion') {
    if (p.bag.potion <= 0) {
      if (socket) socket.emit('chat', { msg: '沒有治癒藥水了！', color: '#ff6666' });
      return false;
    }
    if (p.hp >= p.maxHp) return false;
    p.bag.potion--;
    const heal = 50 + Math.floor(p.con * 1.5);
    p.hp = Math.min(p.maxHp, p.hp + heal);
    io.emit('floatText', { x: p.x, y: p.y - 20, text: `+${heal}`, color: '#44ff44' });
    return true;
  } else if (itemType === 'haste') {
    if (p.bag.haste <= 0) {
      if (socket) socket.emit('chat', { msg: '沒有自我加速藥水了！', color: '#ff6666' });
      return false;
    }
    p.bag.haste--;
    p.hasteTimer = 30 * 30;
    io.emit('floatText', { x: p.x, y: p.y - 28, text: '加速狀態！', color: '#00ffcc' });
    return true;
  } else if (itemType === 'teleport') {
    if (p.bag.teleport <= 0) {
      if (socket) socket.emit('chat', { msg: '沒有瞬間移動卷軸了！', color: '#ff6666' });
      return false;
    }
    p.bag.teleport--;
    p.x = 120 + Math.random() * (WORLD_SIZE - 240);
    p.y = 120 + Math.random() * (WORLD_SIZE - 240);
    p.targetX = p.x; p.targetY = p.y;
    p.targetMonsterId = null; p.targetItemId = null;
    io.emit('floatText', { x: p.x, y: p.y - 25, text: '瞬間移動！', color: '#aaddff' });
    return true;
  } else if (itemType === 'home') {
    if (p.bag.home <= 0) {
      if (socket) socket.emit('chat', { msg: '沒有回家卷軸了！', color: '#ff6666' });
      return false;
    }
    p.bag.home--;
    p.autoPlay = false;
    p.x = TOWN_CENTER.x + (Math.random() * 60 - 30);
    p.y = TOWN_CENTER.y + (Math.random() * 60 - 30);
    p.targetX = p.x; p.targetY = p.y;
    p.targetMonsterId = null; p.targetItemId = null;
    if (socket) socket.emit('chat', { msg: '白光一閃，你回到了安全村莊。', color: '#ffffaa' });
    return true;
  } else if (itemType === 'scroll') {
    if (p.bag.scroll <= 0) {
      if (socket) socket.emit('chat', { msg: '沒有對武器施法的卷軸！', color: '#ff6666' });
      return false;
    }
    p.bag.scroll--;
    const safeLimit = 6;
    const rate = p.weaponPlus < safeLimit ? 1.0 : Math.max(0.15, 0.5 - (p.weaponPlus - safeLimit) * 0.1);
    if (Math.random() < rate) {
      p.weaponPlus++;
      if (socket) socket.emit('chat', { msg: `你的 +${p.weaponPlus - 1} ${p.weaponName} 發出藍光，成功強化至 +${p.weaponPlus}！`, color: '#66ccff' });
      if (p.weaponPlus >= 7) {
        io.emit('chat', { msg: `【全服公告】恭喜 [${p.jobLabel}] ${p.name} 將 ${p.weaponName} 強化至 +${p.weaponPlus}！`, color: '#ff66ff' });
      }
    } else {
      if (socket) socket.emit('chat', { msg: `你的 +${p.weaponPlus} ${p.weaponName} 劇烈發光並化為灰燼！`, color: '#ff4444' });
      p.weaponPlus = 0;
    }
    return true;
  }
  return false;
}

function executeCastSkill(p, socket, slot) {
  if (slot === 'F3' && p.job === 'mage') {
    if (p.mp < 15) {
      if (socket) socket.emit('chat', { msg: '魔力(MP)不足！', color: '#66aaff' });
      return false;
    }
    p.mp -= 15;
    p.skillCooldown = 25;
    const heal = 55 + p.lv * 5 + p.int * 2;
    p.hp = Math.min(p.maxHp, p.hp + heal);
    io.emit('floatText', { x: p.x, y: p.y - 25, text: `治癒 +${heal}`, color: '#66ffff' });
    return true;
  }

  if (slot === 'F2') {
    const m = monsters.find(mon => mon.id === p.targetMonsterId);
    if (!m) {
      if (socket) socket.emit('chat', { msg: '請先點擊鎖定怪物！', color: '#ffaa44' });
      return false;
    }
    const dist = Math.hypot(m.x - p.x, m.y - p.y);
    if (dist > p.attackRange + 35) {
      if (socket) socket.emit('chat', { msg: '距離目標太遠！', color: '#ffaa44' });
      return false;
    }

    if (p.job === 'knight') {
      if (p.mp < 8) { if (socket) socket.emit('chat', { msg: '魔力(MP)不足！', color: '#66aaff' }); return false; }
      p.mp -= 8; p.skillCooldown = 60;
      const dmg = Math.floor((p.baseAtk + p.weaponPlus * 4) * 1.8);
      damageMonster(p, m, dmg, '#ffaa00', '衝擊之暈！');
      m.stunTimer = 60;
      return true;
    } else if (p.job === 'mage') {
      if (p.mp < 20) { if (socket) socket.emit('chat', { msg: '魔力(MP)不足！', color: '#66aaff' }); return false; }
      p.mp -= 20; p.skillCooldown = 35;
      const dmg = Math.floor((20 + p.lv * 5 + p.int * 2.5 + p.weaponPlus * 5));
      projectiles.push({ x: p.x, y: p.y, tx: m.x, ty: m.y, color: '#ff4400', radius: 8, life: 12 });
      damageMonster(p, m, dmg, '#ff5500', '火球術！');
      return true;
    } else if (p.job === 'elf') {
      if (p.mp < 15) { if (socket) socket.emit('chat', { msg: '魔力(MP)不足！', color: '#66aaff' }); return false; }
      p.mp -= 15; p.skillCooldown = 45;
      const dmg = Math.floor((p.baseAtk + p.weaponPlus * 3) * 2.3);
      projectiles.push({ x: p.x, y: p.y, tx: m.x, ty: m.y, color: '#44ff88', radius: 5, life: 10 });
      damageMonster(p, m, dmg, '#44ff88', '三重矢！');
      return true;
    }
  }
  return false;
}

function damageMonster(p, m, dmg, color, prefix = '') {
  m.hp -= dmg;
  io.emit('floatText', { x: m.x, y: m.y - 18, text: `${prefix}-${dmg}`, color });

  if (m.hp <= 0) {
    if (m.isBoss) {
      io.emit('chat', { msg: `【世界首領討伐】英雄 [${p.jobLabel}] ${p.name} 給予 ${m.name} 致命一擊！滿地寶物噴發！`, color: '#ff44ff' });
    } else {
      io.to(p.id).emit('chat', { msg: `擊敗 ${m.name}！獲得 ${m.exp} 經驗值。`, color: '#aaffaa' });
    }
    spawnDrops(m.x, m.y, m.isBoss);
    p.exp += m.exp;
    while (p.exp >= p.maxExp) {
      p.lv++;
      p.exp -= p.maxExp;
      p.maxExp = Math.floor(p.maxExp * 1.45);
      p.maxHp += p.job === 'knight' ? 28 : 16;
      p.maxMp += p.job === 'mage' ? 24 : 8;
      p.hp = p.maxHp;
      p.mp = p.maxMp;
      p.statPoints += 1;
      io.to(p.id).emit('chat', { msg: `恭喜升級至 Lv.${p.lv}！獲得 1 點能力值（按 Ctrl+A 配點）！`, color: '#ffd700' });
    }
    monsters = monsters.filter(mon => mon.id !== m.id);
    p.targetMonsterId = null;
    maintainMonsters();
  }
}

let tickCount = 0;
setInterval(() => {
  tickCount++;

  for (let m of monsters) {
    if (m.stunTimer > 0) m.stunTimer--;
  }

  for (let i = projectiles.length - 1; i >= 0; i--) {
    let proj = projectiles[i];
    proj.x += (proj.tx - proj.x) * 0.35;
    proj.y += (proj.ty - proj.y) * 0.35;
    proj.life--;
    if (proj.life <= 0) projectiles.splice(i, 1);
  }

  for (let id in players) {
    const p = players[id];

    if (p.chatTimer > 0) {
      p.chatTimer--;
      if (p.chatTimer <= 0) p.chatBubble = '';
    }

    const inTown = Math.hypot(p.x - TOWN_CENTER.x, p.y - TOWN_CENTER.y) <= TOWN_RADIUS;
    if (tickCount % 45 === 0) {
      const mpRegen = inTown ? 10 : Math.max(1, Math.floor(p.int / 4));
      if (p.mp < p.maxMp) p.mp = Math.min(p.maxMp, p.mp + mpRegen);
      if (inTown && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + 15);
    }

    if (p.hasteTimer > 0) p.hasteTimer--;
    if (p.skillCooldown > 0) p.skillCooldown--;

    // ==========================================
    // ATS 自動練功掛機 AI 決策邏輯
    // ==========================================
    if (p.autoPlay) {
      // 1. 低血量自動補血（低於 60%）
      if (p.hp < p.maxHp * 0.6) {
        if (p.job === 'mage' && p.mp >= 15 && p.skillCooldown <= 0) {
          executeCastSkill(p, null, 'F3');
        } else if (p.bag.potion > 0 && tickCount % 15 === 0) {
          executeUseItem(p, null, 'potion');
        }
      }

      // 2. 綠水狀態消失時自動補喝綠水
      if (p.hasteTimer <= 0 && p.bag.haste > 0) {
        executeUseItem(p, null, 'haste');
      }

      // 3. 若目前沒有目標，優先撿取 220 範圍內的地面寶物
      if (!p.targetItemId && !p.targetMonsterId) {
        let nearestItem = null;
        let minItemDist = 220;
        for (let it of groundItems) {
          const d = Math.hypot(it.x - p.x, it.y - p.y);
          if (d < minItemDist) { minItemDist = d; nearestItem = it; }
        }
        if (nearestItem) {
          p.targetItemId = nearestItem.id;
        } else {
          // 4. 沒有地面寶物則尋找最近的一般怪物（避免新手誤衝世界王）
          let nearestMon = null;
          let minMonDist = 9999;
          for (let m of monsters) {
            if (m.isBoss && p.lv < 5) continue;
            const d = Math.hypot(m.x - p.x, m.y - p.y);
            if (d < minMonDist) { minMonDist = d; nearestMon = m; }
          }
          if (nearestMon) p.targetMonsterId = nearestMon.id;
        }
      }

      // 5. 鎖定怪物且在射程內時，自動施放 F2 職業攻擊技能
      if (p.targetMonsterId && p.skillCooldown <= 0 && p.mp > p.maxMp * 0.3) {
        executeCastSkill(p, null, 'F2');
      }
    }

    const currentSpeed = p.hasteTimer > 0 ? p.baseSpeed * 1.45 : p.baseSpeed;
    const atkSpeedCd = p.hasteTimer > 0 ? 13 : 20;

    if (p.targetItemId) {
      const item = groundItems.find(it => it.id === p.targetItemId);
      if (!item) {
        p.targetItemId = null;
      } else {
        const dx = item.x - p.x;
        const dy = item.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 24) {
          p.x += (dx / dist) * currentSpeed;
          p.y += (dy / dist) * currentSpeed;
        } else {
          if (item.type === 'gold') p.gold += item.amount;
          else p.bag[item.type]++;
          io.to(p.id).emit('chat', { msg: `撿起了【${item.name}】`, color: item.color });
          groundItems = groundItems.filter(it => it.id !== item.id);
          p.targetItemId = null;
        }
      }
      continue;
    }

    if (p.targetMonsterId) {
      const m = monsters.find(mon => mon.id === p.targetMonsterId);
      if (!m) {
        p.targetMonsterId = null;
      } else {
        p.targetX = m.x;
        p.targetY = m.y;
      }
    }

    const dx = p.targetX - p.x;
    const dy = p.targetY - p.y;
    const dist = Math.hypot(dx, dy);
    const stopDist = p.targetMonsterId ? (p.attackRange + (monsters.find(m => m.id === p.targetMonsterId)?.radius || 0) - 10) : 4;

    if (dist > stopDist) {
      p.x += (dx / dist) * currentSpeed;
      p.y += (dy / dist) * currentSpeed;
    } else if (p.targetMonsterId && p.attackCooldown <= 0) {
      const m = monsters.find(mon => mon.id === p.targetMonsterId);
      if (m) {
        if (p.job === 'elf') projectiles.push({ x: p.x, y: p.y, tx: m.x, ty: m.y, color: '#ffffaa', radius: 3, life: 6 });
        if (p.job === 'mage') projectiles.push({ x: p.x, y: p.y, tx: m.x, ty: m.y, color: '#88ccff', radius: 4, life: 7 });

        const totalAtk = p.baseAtk + p.weaponPlus * 3;
        const dmg = Math.floor(totalAtk * (0.85 + Math.random() * 0.3));
        p.attackCooldown = atkSpeedCd;
        damageMonster(p, m, dmg, '#ffff44');

        if (m.hp > 0 && m.stunTimer <= 0) {
          p.hp -= m.atk;
          io.emit('floatText', { x: p.x, y: p.y - 15, text: `-${m.atk}`, color: '#ff4444' });
          if (p.hp <= 0) {
            io.to(p.id).emit('chat', { msg: '你陣亡了！已在安全村莊復活（損失 20% 金幣）。', color: '#ff3333' });
            p.hp = p.maxHp; p.mp = p.maxMp;
            p.x = TOWN_CENTER.x; p.y = TOWN_CENTER.y;
            p.targetX = p.x; p.targetY = p.y;
            p.targetMonsterId = null; p.hasteTimer = 0; p.autoPlay = false;
            p.gold = Math.floor(p.gold * 0.8);
          }
        }
      }
    }
    if (p.attackCooldown > 0) p.attackCooldown--;
  }

  io.emit('state', { players, monsters, groundItems, projectiles });
}, 1000 / 30);

server.listen(process.env.PORT || 3000, () => {
  console.log('=======================================================');
  console.log('ATS 自動掛機 + 古典血魔球伺服器已啟動: http://localhost:3000');
  console.log('=======================================================');
});
