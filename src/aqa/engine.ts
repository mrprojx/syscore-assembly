export const MEM_WORDS = 1000
export const STEP_LIMIT = 100000

export interface Instr {
  op: string // MOV, ADD, ... B, LDR, STR, HALT, or DAT (a data cell)
  cond: number
  rd: number
  rn: number
  rm: number
  imm: number // immediate, memory address, branch target or data value
  hasImm: boolean
  ind: boolean // LDR/STR in [Rn] or [Rn+offset] form
  line: number
  text: string
  word: number // its encoded word, used to spot instructions edited in memory
}

export interface AsmError {
  line: number
  message: string
}

export interface Program {
  instrs: Instr[]
  words: number[]
  errors: AsmError[]
  warnings: AsmError[] // things Peter Higginson's simulator would reject
}

export interface CpuState {
  regs: number[]
  pc: number
  n: boolean
  z: boolean
  c: boolean
  v: boolean
  mem: Uint32Array
  halted: boolean
  cir: number
  mar: number
  mbr: number
  steps: number
  message: string
  input: number[]
  output: string
  waiting: boolean
  byteMode: boolean
}

const CONDS: Record<string, number> = {
  EQ: 0, NE: 1, CS: 2, HS: 2, CC: 3, LO: 3, MI: 4, PL: 5, VS: 6, VC: 7,
  HI: 8, LS: 9, GE: 10, LT: 11, GT: 12, LE: 13,
}
const DP: Record<string, number> = {
  AND: 0, EOR: 1, SUB: 2, ADD: 4, CMP: 10, ORR: 12, MOV: 13, MVN: 15,
}

function parseNum(s: string): number {
  const m = /^(-?)(0x[0-9a-f]+|0b[01]+|\d+)$/i.exec(s.trim())
  if (!m) return NaN
  const v = Number(m[2])
  return m[1] ? -v : v
}

// ARM "modified immediate": an 8-bit value rotated right by an even amount.
function encodeImm(v: number): number | null {
  const x = v >>> 0
  for (let rot = 0; rot < 16; rot++) {
    const r = rot === 0 ? x : ((x << (2 * rot)) | (x >>> (32 - 2 * rot))) >>> 0
    if (r <= 255) return (rot << 8) | r
  }
  return null
}

export function assemble(source: string): Program {
  const errors: AsmError[] = []
  const warnings: AsmError[] = []
  const instrs: Instr[] = []
  const labels = new Map<string, number>()
  const fixups: { ins: Instr; label: string }[] = []

  source.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    const fail = (message: string) => errors.push({ line, message })
    const warn = (message: string) => warnings.push({ line, message })
    const mk = (op: string, text: string): Instr => ({
      op, cond: 14, rd: 0, rn: 0, rm: 0, imm: 0, hasImm: false, ind: false, line, text, word: 0,
    })

    // Anything after a / is a comment. We also accept ; but warn about it.
    const cm = /\/.*$|;.*$/.exec(raw)
    if (cm?.[0].startsWith(';')) warn('his simulator only starts a comment at /, so ; would be an error there')
    let text = (cm ? raw.slice(0, cm.index) : raw).trim()

    const lab = /^([A-Za-z_]\w*)\s*:\s*(.*)$/.exec(text)
    if (lab) {
      const key = lab[1].toUpperCase()
      if (labels.has(key)) fail(`Label "${lab[1]}" is used more than once`)
      labels.set(key, instrs.length)
      text = lab[2].trim()
    }
    if (!text) return

    // Data cells: DAT 5, DAT label, or just a number.
    const dat = /^DAT\s+(\S+)$/i.exec(text)
    if (dat || /^-?(0x[0-9a-f]+|\d+)$/i.test(text)) {
      const arg = dat ? dat[1] : text
      const d = mk('DAT', `DAT ${arg}`)
      const v = parseNum(arg)
      if (!Number.isNaN(v)) d.imm = v
      else if (/^[A-Za-z_]\w*$/.test(arg)) fixups.push({ ins: d, label: arg })
      else fail(`"${arg}" is not a number or a label`)
      instrs.push(d)
      return
    }

    const m = /^([A-Za-z]+)\s*(.*)$/.exec(text)
    if (!m) {
      fail(`Cannot understand "${text}"`)
      return
    }
    let mn = m[1].toUpperCase()
    if (mn === 'HLT') {
      mn = 'HALT'
      warn('HLT is not an AQA instruction; use HALT')
    }
    const args = m[2] ? m[2].split(',').map((a) => a.trim()) : []
    const ins = mk(mn, `${mn} ${args.join(', ')}`.trim())

    const need = (n: number) => {
      if (args.length === n) return true
      fail(`${mn} needs ${n} operand${n === 1 ? '' : 's'}`)
      return false
    }
    const reg = (s: string) => {
      const r = /^R(\d+)$/i.exec(s)
      if (!r || Number(r[1]) > 12) {
        fail(`"${s}" is not a register (use R0 to R12)`)
        return 0
      }
      return Number(r[1])
    }
    const checkImm = () => {
      const v = ins.imm
      const ok = encodeImm(v) !== null
      if (mn === 'MOV') {
        if (!ok && !(v >= 0 && v < 2 ** 26)) warn(`#${v} is outside the range his simulator allows for MOV`)
      } else if (mn === 'LSL' || mn === 'LSR') {
        if (v < 0 || v > 31) warn(`a shift of #${v} is outside 0 to 31`)
      } else if (!ok) {
        warn(`#${v} cannot be used with ${mn} in his simulator (only an 8-bit value rotated by an even number of bits; only MOV takes bigger constants)`)
      }
    }
    const op2 = (s: string) => {
      if (s.startsWith('#')) {
        const v = parseNum(s.slice(1))
        if (Number.isNaN(v)) fail(`"${s}" is not a valid number`)
        else {
          ins.imm = v
          ins.hasImm = true
          checkImm()
        }
      } else ins.rm = reg(s)
    }
    const target = (s: string) => {
      const n = parseNum(s)
      if (!Number.isNaN(n) && n >= 0) ins.imm = n
      else if (/^[A-Za-z_]\w*$/.test(s)) fixups.push({ ins, label: s })
      else fail(`"${s}" is not a memory address or a label`)
    }
    const ref = (s: string) => {
      const ind = /^\[\s*(R\d+)\s*(?:\+\s*(\S+?)\s*)?\]$/i.exec(s)
      if (ind) {
        ins.ind = true
        ins.rn = reg(ind[1])
        if (ind[2]) target(ind[2])
      } else target(s)
    }

    const b = /^B(EQ|NE|CS|HS|CC|LO|MI|PL|VS|VC|HI|LS|GE|LT|GT|LE)?$/.exec(mn)
    if (mn === 'HALT') need(0)
    else if (mn === 'MOV' || mn === 'MVN') {
      if (need(2)) {
        ins.rd = reg(args[0])
        op2(args[1])
      }
    } else if (mn === 'CMP') {
      if (need(2)) {
        ins.rn = reg(args[0])
        op2(args[1])
      }
    } else if (['ADD', 'SUB', 'AND', 'ORR', 'EOR', 'LSL', 'LSR'].includes(mn)) {
      if (need(3)) {
        ins.rd = reg(args[0])
        ins.rn = reg(args[1])
        op2(args[2])
      }
    } else if (mn === 'LDR' || mn === 'STR') {
      if (need(2)) {
        ins.rd = reg(args[0])
        ref(args[1])
      }
    } else if (mn === 'INP' || mn === 'OUT') {
      if (args.length < 1 || args.length > 2) fail(`${mn} needs a register and an optional device number`)
      else {
        ins.rd = reg(args[0])
        const d = args[1] === undefined ? (mn === 'INP' ? 2 : 4) : parseNum(args[1])
        const known = mn === 'INP' ? [2, 8] : [4, 5, 6, 7, 8]
        if (Number.isNaN(d) || !known.includes(d)) fail(`${mn} device ${args[1]} is not supported yet (use ${known.join(', ')})`)
        else ins.imm = d
      }
    } else if (b) {
      ins.op = 'B'
      ins.cond = b[1] ? CONDS[b[1]] : 14
      if (b[1] && !['EQ', 'NE', 'GT', 'LT'].includes(b[1])) warn(`B${b[1]} is not in the AQA instruction set (only EQ, NE, GT, LT)`)
      if (need(1)) fixups.push({ ins, label: args[0] })
    } else {
      fail(`Unknown instruction "${m[1]}"`)
      return
    }
    instrs.push(ins)
  })

  for (const f of fixups) {
    const t = labels.get(f.label.toUpperCase())
    if (t === undefined) errors.push({ line: f.ins.line, message: `Unknown label "${f.label}"` })
    else f.ins.imm = t
  }
  errors.sort((x, y) => x.line - y.line)
  const words = instrs.map(encode)
  instrs.forEach((ins, i) => {
    ins.word = words[i]
  })
  return { instrs, words, errors, warnings }
}

function encode(ins: Instr, idx: number): number {
  if (ins.op === 'DAT') return ins.imm >>> 0
  if (ins.op === 'HALT') return 0xef000000
  if (ins.op === 'INP' || ins.op === 'OUT') {
    return (0xef000000 | ((ins.op === 'INP' ? 1 : 2) << 16) | (ins.rd << 12) | ins.imm) >>> 0
  }
  if (ins.op === 'B') {
    // His page shows GT and LT with the two codes swapped compared with the ARM manual.
    const cond = ins.cond === 12 ? 11 : ins.cond === 11 ? 12 : ins.cond
    return ((cond << 28) | 0x0a000000 | ((ins.imm - idx - 2) & 0xffffff)) >>> 0
  }
  if (ins.op === 'LDR' || ins.op === 'STR') {
    if (ins.ind) {
      const base = ins.op === 'LDR' ? 0xe5900000 : 0xe5800000
      return (base | (ins.rn << 16) | (ins.rd << 12) | ((ins.imm * 4) & 0xfff)) >>> 0
    }
    const off = ins.imm * 4 - (idx * 4 + 8)
    const base = ins.op === 'LDR' ? 0xe59f0000 : 0xe58f0000
    return ((off < 0 ? base & ~0x800000 : base) | (ins.rd << 12) | (Math.abs(off) & 0xfff)) >>> 0
  }
  if (ins.op === 'LSL' || ins.op === 'LSR') {
    const type = ins.op === 'LSR' ? 1 : 0
    const tail = ins.hasImm
      ? ((ins.imm & 31) << 7) | (type << 5) | ins.rn
      : (ins.rm << 8) | (type << 5) | 0x10 | ins.rn
    return (0xe1a00000 | (ins.rd << 12) | tail) >>> 0
  }
  const isMove = ins.op === 'MOV' || ins.op === 'MVN'
  const rn = isMove ? 0 : ins.rn
  const rd = ins.op === 'CMP' ? 0 : ins.rd
  const s = ins.op === 'CMP' ? 1 : 0
  // Big MOV constants use a private encoding in his simulator; ours is approximate.
  const op2 = ins.hasImm ? (encodeImm(ins.imm) ?? (ins.imm & 0xfff)) : ins.rm
  return (
    (0xe0000000 | (ins.hasImm ? 1 << 25 : 0) | (DP[ins.op] << 21) | (s << 20) | (rn << 16) | (rd << 12) | op2) >>> 0
  )
}

const OPS: Record<number, string> = { 0: 'AND', 1: 'EOR', 2: 'SUB', 4: 'ADD', 10: 'CMP', 12: 'ORR', 13: 'MOV', 15: 'MVN' }

// Turns a word found in memory back into an instruction (the reverse of encode).
export function decode(w: number, idx: number): Instr | null {
  const mk = (op: string, f: Partial<Instr>): Instr => ({
    op, cond: 14, rd: 0, rn: 0, rm: 0, imm: 0, hasImm: false, ind: false, line: 0, text: op, word: w, ...f,
  })
  const ok = (i: Instr) => (i.rd > 12 || i.rn > 12 || i.rm > 12 ? null : i)
  const bits = (hi: number, lo: number) => (w >>> lo) & ((1 << (hi - lo + 1)) - 1)
  const cond = bits(31, 28)
  if (w === 0xef000000) return mk('HALT', {})
  if (bits(31, 24) === 0xef) {
    const kind = bits(23, 16)
    if (kind !== 1 && kind !== 2) return null
    return ok(mk(kind === 1 ? 'INP' : 'OUT', { rd: bits(15, 12), imm: bits(11, 0) }))
  }
  if (bits(27, 25) === 5) {
    if (cond === 15) return null
    let off = bits(23, 0)
    if (off & 0x800000) off -= 0x1000000
    const c = cond === 12 ? 11 : cond === 11 ? 12 : cond
    return mk('B', { cond: c, imm: idx + 2 + off })
  }
  if (bits(27, 26) === 1) {
    const up = bits(23, 23)
    const rn = bits(19, 16)
    const rd = bits(15, 12)
    const off = bits(11, 0)
    if (cond !== 14 || bits(25, 25) || !bits(24, 24) || bits(22, 21)) return null
    const op = bits(20, 20) ? 'LDR' : 'STR'
    if (rn === 15) {
      const byteAddr = idx * 4 + 8 + (up ? off : -off)
      if (byteAddr < 0 || byteAddr % 4) return null
      return ok(mk(op, { rd, imm: byteAddr / 4 }))
    }
    if (off % 4) return null
    return ok(mk(op, { rd, rn, ind: true, imm: up ? off / 4 : -off / 4 }))
  }
  if (bits(27, 26) === 0) {
    const op = OPS[bits(24, 21)]
    const rn = bits(19, 16)
    const rd = bits(15, 12)
    const o2 = bits(11, 0)
    if (cond !== 14 || !op || bits(20, 20) !== (op === 'CMP' ? 1 : 0)) return null
    const isMove = op === 'MOV' || op === 'MVN'
    const base = { rn: isMove ? 0 : rn, rd: op === 'CMP' ? 0 : rd }
    if (bits(25, 25)) {
      const r = 2 * bits(11, 8)
      const v = o2 & 0xff
      return ok(mk(op, { ...base, hasImm: true, imm: r ? ((v >>> r) | (v << (32 - r))) >>> 0 : v }))
    }
    if (o2 >>> 4 === 0) return ok(mk(op, { ...base, rm: bits(3, 0) }))
    if (op !== 'MOV' || bits(6, 5) > 1) return null
    const shift = bits(6, 5) ? 'LSR' : 'LSL'
    if (bits(4, 4) === 0) return ok(mk(shift, { rd, rn: bits(3, 0), hasImm: true, imm: bits(11, 7) }))
    if (bits(7, 7)) return null
    return ok(mk(shift, { rd, rn: bits(3, 0), rm: bits(11, 8) }))
  }
  return null
}

export function createState(words: number[]): CpuState {
  const mem = new Uint32Array(MEM_WORDS)
  words.forEach((w, i) => {
    mem[i] = w
  })
  return {
    regs: new Array<number>(13).fill(0), pc: 0, n: false, z: false, c: false, v: false,
    mem, halted: false, cir: 0, mar: 0, mbr: 0, steps: 0, message: '',
    input: [], output: '', waiting: false, byteMode: false,
  }
}

export function cloneState(s: CpuState): CpuState {
  return { ...s, regs: [...s.regs], mem: s.mem.slice(), input: [...s.input] }
}

export const flagString = (s: CpuState) => `${+s.n}${+s.z}${+s.c}${+s.v}`

function passes(cond: number, s: CpuState): boolean {
  switch (cond) {
    case 0: return s.z
    case 1: return !s.z
    case 2: return s.c
    case 3: return !s.c
    case 4: return s.n
    case 5: return !s.n
    case 6: return s.v
    case 7: return !s.v
    case 8: return s.c && !s.z
    case 9: return !s.c || s.z
    case 10: return s.n === s.v
    case 11: return s.n !== s.v
    case 12: return !s.z && s.n === s.v
    case 13: return s.z || s.n !== s.v
    default: return true
  }
}

export function step(prog: Instr[], s: CpuState): void {
  const word = s.mem[s.pc] ?? 0
  const known = prog[s.pc]
  // Run what is in memory: use the assembled instruction if its word is unchanged, otherwise decode the word.
  const ins = known && known.op !== 'DAT' && known.word === word ? known : decode(word, s.pc)
  s.mar = s.pc
  s.cir = s.mbr = word
  s.pc += 1
  s.steps += 1
  if (!ins) {
    s.halted = true
    s.message = `Error: Bad instruction at address ${s.mar}. Add HALT before your data, or at the end of the program.`
    return
  }
  s.message = ins.line ? `Line ${ins.line}: ${ins.text}` : `Address ${s.mar}: ${ins.op} (an instruction changed in memory)`
  if (!passes(ins.cond, s)) return
  const a = s.regs[ins.rn]
  const b = ins.hasImm ? ins.imm >>> 0 : s.regs[ins.rm]
  const set = (v: number) => {
    s.regs[ins.rd] = v >>> 0
  }
  switch (ins.op) {
    case 'MOV': set(b); break
    case 'MVN': set(~b); break
    case 'ADD': set(a + b); break
    case 'SUB': set(a - b); break
    case 'AND': set(a & b); break
    case 'ORR': set(a | b); break
    case 'EOR': set(a ^ b); break
    case 'LSL': set((b & 0xff) >= 32 ? 0 : a << (b & 0xff)); break
    case 'LSR': set((b & 0xff) >= 32 ? 0 : a >>> (b & 0xff)); break
    case 'CMP': {
      const r = (a - b) >>> 0
      s.n = r >>> 31 === 1
      s.z = r === 0
      s.c = a >= b
      s.v = (((a ^ b) & (a ^ r)) >>> 31) === 1
      break
    }
    case 'B': s.pc = ins.imm; break
    case 'LDR':
    case 'STR': {
      const base = s.byteMode ? s.regs[ins.rn] >>> 2 : s.regs[ins.rn]
      const addr = ins.ind ? base + ins.imm : ins.imm
      if (addr < 0 || addr >= MEM_WORDS) {
        s.halted = true
        s.message = `Error: line ${ins.line} uses address ${addr}, outside memory (0 to ${MEM_WORDS - 1})`
      } else if (ins.op === 'LDR') set(s.mem[addr])
      else {
        s.mem[addr] = s.regs[ins.rd]
        const target = prog[addr]
        if (target && target.op !== 'DAT') s.message += ' (note: this changed an instruction in memory)'
      }
      break
    }
    case 'INP':
      if (ins.imm === 8) set(Math.floor(Math.random() * 2 ** 32))
      else if (s.input.length) set(s.input.shift() ?? 0)
      else {
        s.waiting = true
        s.pc -= 1
        s.steps -= 1
        s.message = 'Waiting for input: type a number in the Input box and press Enter.'
      }
      break
    case 'OUT': {
      const v = s.regs[ins.rd]
      if (ins.imm === 4) s.output += `${v | 0} `
      else if (ins.imm === 5) s.output += `${v} `
      else if (ins.imm === 6) s.output += `0x${v.toString(16)} `
      else if (ins.imm === 7) s.output += String.fromCharCode(v & 0xff)
      else {
        // Device 8: null-terminated string, four characters per word, lowest byte first.
        let a = v
        let end = false
        while (!end && a < MEM_WORDS) {
          for (let k = 0; k < 4 && !end; k++) {
            const ch = (s.mem[a] >>> (8 * k)) & 0xff
            if (ch === 0) end = true
            else s.output += String.fromCharCode(ch)
          }
          a++
        }
      }
      break
    }
    case 'HALT':
      s.halted = true
      s.message = 'Program HALTED. Press Reset to run it again.'
      break
  }
}

export function run(prog: Instr[], s: CpuState): void {
  while (!s.halted && !s.waiting && s.steps < STEP_LIMIT) step(prog, s)
  if (!s.halted && !s.waiting) {
    s.halted = true
    s.message = `Stopped after ${STEP_LIMIT.toLocaleString()} steps. Check for an infinite loop.`
  }
}
