import { useRef, useState } from 'react'
import { MEM_WORDS, assemble, cloneState, createState, flagString, run, step } from './engine'
import type { CpuState, Program } from './engine'
import './lab.css'

type View = 'hex' | 'signed' | 'unsigned' | 'binary'

const SAMPLES = [
  {
    name: 'Add two numbers',
    code: 'MOV R0, #7\nMOV R1, #5\nADD R2, R0, R1\nSTR R2, 100\nHALT',
  },
  {
    name: 'Sum 1 to 5 (loop)',
    code: 'MOV R0, #5\nMOV R1, #0\nloop:\nADD R1, R1, R0\nSUB R0, R0, #1\nCMP R0, #0\nBGT loop\nSTR R1, 100\nHALT',
  },
  {
    name: 'Larger of two numbers',
    code: 'MOV R0, #12\nMOV R1, #30\nCMP R0, R1\nBGT done\nMOV R0, R1\ndone:\nSTR R0, 100\nHALT',
  },
]

const hex = (n: number) => 'x' + n.toString(16).padStart(8, '0')
const bin = (n: number) => n.toString(2).padStart(32, '0')

function fmt(n: number, view: View) {
  if (view === 'hex') return hex(n)
  if (view === 'signed') return String(n | 0)
  if (view === 'unsigned') return String(n)
  return bin(n)
}

const tip = (n: number) => `Hex ${hex(n)}\nSigned ${n | 0}\nUnsigned ${n}\nBinary ${bin(n)}`

export default function AqaLab() {
  const [source, setSource] = useState(SAMPLES[0].code)
  const [prog, setProg] = useState<Program | null>(null)
  const [cpu, setCpu] = useState<CpuState>(() => createState([]))
  const [view, setView] = useState<View>('hex')
  const [message, setMessage] = useState('Type a program or choose one from Select, then press Assemble.')
  const fileRef = useRef<HTMLInputElement>(null)

  const doAssemble = () => {
    const p = assemble(source)
    if (p.errors.length) {
      const e = p.errors[0]
      setProg(null)
      setCpu(createState([]))
      setMessage(`Error on line ${e.line}: ${e.message}` + (p.errors.length > 1 ? ` (and ${p.errors.length - 1} more)` : ''))
      return
    }
    setProg(p)
    setCpu(createState(p.words))
    setMessage(
      `Assembled ${p.instrs.length} instructions. Press Run or Step.` +
        (p.warnings.length
          ? ` Heads-up, his simulator may reject: ${p.warnings.map((w) => `line ${w.line}: ${w.message}`).join(' | ')}`
          : ''),
    )
  }

  const advance = (all: boolean) => {
    if (!prog || cpu.halted) return
    const s = cloneState(cpu)
    if (all) run(prog.instrs, s)
    else step(prog.instrs, s)
    setCpu(s)
    setMessage(s.message)
  }

  const reset = () => {
    setCpu(createState(prog ? prog.words : []))
    setMessage(prog ? 'Reset. Press Run or Step.' : 'Reset.')
  }

  const edit = (code: string) => {
    setSource(code)
    setProg(null)
    setCpu(createState([]))
  }

  const loadFile = (f: File | undefined) => {
    if (!f) return
    f.text().then((t) => {
      edit(t)
      setMessage(`Loaded ${f.name}. Press Assemble.`)
    })
  }

  const regRows: [string, number][] = [['PC', cpu.pc]]
  for (let i = 12; i >= 0; i--) regRows.push([`R${i}`, cpu.regs[i]])
  const rows = Array.from({ length: MEM_WORDS / 5 }, (_, r) => r * 5)
  const canRun = prog !== null && !cpu.halted

  return (
    <div className="lab">
      <header className="lab-header">
        <a href="#/">SySCore Assembly Compiler</a>
        <h1>AQA assembly</h1>
      </header>

      <div className="lab-grid">
        <section className="panel code">
          <h2>Assembly language</h2>
          <textarea
            aria-label="Assembly program"
            spellCheck={false}
            value={source}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="buttons">
            <button className="primary" onClick={doAssemble}>Assemble</button>
            <button disabled={!canRun} onClick={() => advance(true)}>Run</button>
            <button disabled={!canRun} onClick={() => advance(false)}>Step</button>
          </div>
          <div className="buttons">
            <button onClick={reset}>Reset</button>
            <button onClick={() => fileRef.current?.click()}>Load</button>
            <input ref={fileRef} type="file" accept=".txt,.s,.asm" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
            <select
              aria-label="Example programs"
              value=""
              onChange={(e) => {
                const s = SAMPLES.find((x) => x.name === e.target.value)
                if (s) edit(s.code)
              }}
            >
              <option value="">Select</option>
              {SAMPLES.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
            <select aria-label="Memory view" value={view} onChange={(e) => setView(e.target.value as View)}>
              <option value="hex">hex</option>
              <option value="signed">signed decimal</option>
              <option value="unsigned">unsigned decimal</option>
              <option value="binary">binary</option>
            </select>
          </div>
          <p className={message.startsWith('Error') ? 'msg error' : 'msg'} role="status">{message}</p>
        </section>

        <section className="panel">
          <h2>Registers</h2>
          <dl className="regs-list">
            {regRows.map(([name, val]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{fmt(val, view)}</dd>
              </div>
            ))}
          </dl>
          <dl className="internals">
            <div><dt>CIR</dt><dd>{cpu.cir.toString(16).padStart(8, '0')}</dd></div>
            <div><dt>MAR</dt><dd>{String(cpu.mar).padStart(4, '0')}</dd></div>
            <div><dt>MBR</dt><dd>{cpu.mbr.toString(16).padStart(8, '0')}</dd></div>
            <div><dt>NZCV</dt><dd>{flagString(cpu)}</dd></div>
          </dl>
        </section>

        <section className="panel memory">
          <h2>Main memory <small>{MEM_WORDS} words of 32 bits</small></h2>
          <div className={`scroll ${view}`}>
            <div className="mem-row mem-head">
              <b />
              {[0, 1, 2, 3, 4].map((c) => <b key={c}>{c}</b>)}
            </div>
            {rows.map((base) => (
              <div className="mem-row" key={base}>
                <b>{String(base).padStart(3, '0')}</b>
                {[0, 1, 2, 3, 4].map((c) => {
                  const a = base + c
                  return (
                    <span key={c} className={a === cpu.pc ? 'pc' : ''} title={tip(cpu.mem[a])}>
                      {fmt(cpu.mem[a], view)}
                    </span>
                  )
                })}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}
