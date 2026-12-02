import { useEffect, useRef, useState } from 'react'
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
  {
    name: 'Add two inputs',
    code: 'INP R0\nINP R1\nADD R2, R0, R1\nOUT R2\nHALT',
  },
  {
    name: 'Countdown with output',
    code: 'MOV R0, #5\nloop:\nOUT R0\nSUB R0, R0, #1\nCMP R0, #0\nBGT loop\nHALT',
  },
  {
    name: 'Print Hi!',
    code: 'MOV R0, #72\nOUT R0, 7\nMOV R0, #105\nOUT R0, 7\nMOV R0, #33\nOUT R0, 7\nHALT',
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

interface CellProps {
  value: number
  display: string
  className?: string
  title?: string
  onCommit: (text: string) => void
}

// A value you can click to change. Type a number (decimal, or hex like 0x1F) and press Enter.
function Cell({ value, display, className, title, onCommit }: CellProps) {
  const [text, setText] = useState<string | null>(null)
  const skip = useRef(false)
  const open = () => {
    skip.current = false
    setText(String(value | 0))
  }
  if (text !== null) {
    const finish = (save: boolean) => {
      if (skip.current) return
      skip.current = true
      if (save) onCommit(text)
      setText(null)
    }
    return (
      <input
        className="cell-edit"
        aria-label="New value"
        autoFocus
        value={text}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(true)
          else if (e.key === 'Escape') finish(false)
        }}
      />
    )
  }
  return (
    <span
      className={className}
      title={title}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter') open()
      }}
    >
      {display}
    </span>
  )
}

export default function AqaLab() {
  const [source, setSource] = useState('')
  const [prog, setProg] = useState<Program | null>(null)
  const [cpu, setCpu] = useState<CpuState>(() => createState([]))
  const [view, setView] = useState<View>('hex')
  const [message, setMessage] = useState('Type a program or choose one from Select, then press Assemble.')
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const mode = useRef<'run' | 'step'>('run')
  const [inputText, setInputText] = useState('')
  const [byteMode, setByteMode] = useState(false)

  useEffect(() => {
    if (cpu.waiting) inputRef.current?.focus()
  }, [cpu.waiting])

  const doAssemble = () => {
    if (!source.trim()) {
      setMessage('Error: there is no program to assemble. Type one, or choose one from Select.')
      return
    }
    const p = assemble(source)
    if (p.errors.length) {
      const e = p.errors[0]
      setMessage(`Error on line ${e.line}: ${e.message}` + (p.errors.length > 1 ? ` (and ${p.errors.length - 1} more)` : ''))
      return
    }
    setProg(p)
    setCpu(createState(p.words))
    setMessage(`Assembled ${p.instrs.length} instructions. Press Run or Step.`)
  }

  const exec = (s: CpuState, all: boolean) => {
    const code = prog ? prog.instrs : []
    s.byteMode = byteMode
    if (all) run(code, s)
    else step(code, s)
    setCpu(s)
    setMessage(s.message)
  }

  const advance = (all: boolean) => {
    if (cpu.halted || cpu.waiting) return
    mode.current = all ? 'run' : 'step'
    exec(cloneState(cpu), all)
  }

  const submitInput = () => {
    const v = Number(inputText.trim())
    if (!cpu.waiting || inputText.trim() === '' || !Number.isInteger(v)) {
      setMessage('Error: type a whole number (decimal, or hex like 0x1F) in the Input box.')
      return
    }
    const s = cloneState(cpu)
    s.input.push(v >>> 0)
    s.waiting = false
    setInputText('')
    exec(s, mode.current === 'run')
  }

  const change = (text: string, apply: (s: CpuState, v: number) => void) => {
    const v = Number(text.trim())
    if (text.trim() === '' || !Number.isInteger(v)) {
      setMessage('Error: type a whole number (decimal, or hex like 0x1F).')
      return
    }
    const s = cloneState(cpu)
    apply(s, v >>> 0)
    setCpu(s)
    setMessage('Value changed.')
  }

  const reset = () => {
    setCpu(createState(prog ? prog.words : []))
    setMessage(prog ? 'Reset. Press Run or Step.' : 'Reset.')
  }

  const edit = (code: string) => {
    setSource(code)
  }

  const loadFile = (f: File | undefined) => {
    if (!f) return
    f.text().then((t) => {
      edit(t)
      setMessage(`Loaded ${f.name}. Press Assemble.`)
    })
  }

  const unit = byteMode ? 4 : 1
  const regRows: [string, number][] = [['PC', cpu.pc * unit]]
  for (let i = 12; i >= 0; i--) regRows.push([`R${i}`, cpu.regs[i]])
  const rows = Array.from({ length: MEM_WORDS / 5 }, (_, r) => r * 5)
  const canRun = !cpu.halted && !cpu.waiting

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
            placeholder="Type or paste your program here, or choose one from Select."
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
            <select aria-label="Addressing" value={byteMode ? 'byte' : 'word'} onChange={(e) => setByteMode(e.target.value === 'byte')}>
              <option value="word">word mode</option>
              <option value="byte">byte mode</option>
            </select>
            <button
              onClick={() => {
                setProg(null)
                setCpu(createState([]))
                setMessage('Memory cleared.')
              }}
            >
              Clear memory
            </button>
          </div>
          <p className={message.startsWith('Error') ? 'msg error' : 'msg'} role="status">{message}</p>
        </section>

        <div className="stack">
        <section className="panel">
          <h2>Registers</h2>
          <dl className="regs-list">
            {regRows.map(([name, val]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  <Cell
                    value={val}
                    display={fmt(val, view)}
                    onCommit={(t) =>
                      change(t, (s, v) => {
                        if (name === 'PC') s.pc = byteMode ? v >>> 2 : v
                        else s.regs[Number(name.slice(1))] = v
                      })
                    }
                  />
                </dd>
              </div>
            ))}
          </dl>
          <dl className="internals">
            <div><dt>CIR</dt><dd>{cpu.cir.toString(16).padStart(8, '0')}</dd></div>
            <div><dt>MAR</dt><dd>{String(cpu.mar * unit).padStart(4, '0')}</dd></div>
            <div><dt>MBR</dt><dd>{cpu.mbr.toString(16).padStart(8, '0')}</dd></div>
            <div><dt>NZCV</dt><dd>{flagString(cpu)}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <h2>Input and output</h2>
          <div className="buttons">
            <input
              ref={inputRef}
              aria-label="Input"
              className="io-input"
              disabled={!cpu.waiting}
              placeholder={cpu.waiting ? 'Type a number, press Enter' : 'Waiting for INP'}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitInput()
              }}
            />
            <button disabled={!cpu.waiting} onClick={submitInput}>Enter</button>
          </div>
          <pre className="output" aria-label="Program output">{cpu.output}</pre>
        </section>
        </div>

        <section className="panel memory">
          <h2>Main memory <small>{MEM_WORDS} words of 32 bits</small></h2>
          <div className={`scroll ${view}`}>
            <div className="mem-row mem-head">
              <b />
              {[0, 1, 2, 3, 4].map((c) => <b key={c}>{c * unit}</b>)}
            </div>
            {rows.map((base) => (
              <div className="mem-row" key={base}>
                <b>{String(base * unit).padStart(3, '0')}</b>
                {[0, 1, 2, 3, 4].map((c) => {
                  const a = base + c
                  return (
                    <Cell
                      key={c}
                      className={a === cpu.pc ? 'pc' : ''}
                      title={tip(cpu.mem[a])}
                      value={cpu.mem[a]}
                      display={fmt(cpu.mem[a], view)}
                      onCommit={(t) =>
                        change(t, (s, v) => {
                          s.mem[a] = v
                        })
                      }
                    />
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
