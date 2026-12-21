import { useRef } from 'react'
import { FILE_EXTENSION } from '../study/file'

const ACCEPT = `${FILE_EXTENSION},.json,application/json`

export function FilePicker({ label, onFile, primary }: { label: string; onFile: (f: File) => void; primary?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className={primary ? 'btn primary' : 'btn'} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        aria-label={label}
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onFile(f)
          e.target.value = ''
        }}
      />
    </>
  )
}
