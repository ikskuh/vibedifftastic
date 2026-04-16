export type DiffType = 'all' | 'staged' | 'unstaged'
export type ViewMode = 'unified' | 'split'

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed'

export interface FileDiff {
  path: string
  oldPath?: string
  status: FileStatus
  additions: number
  deletions: number
  isBinary: boolean
  error?: string
  chunks: DiffChunk[]
}

export interface DiffChunk {
  header: string
  lines: DiffLine[]
}

export type LineType = 'context' | 'added' | 'deleted' | 'modified'

export interface DiffLine {
  type: LineType
  lhs?: LineSide
  rhs?: LineSide
}

export interface LineSide {
  lineNumber: number
  content: string
  changes?: ChangeSpan[]
}

export interface ChangeSpan {
  start: number
  end: number
}

export interface DiffResult {
  files: FileDiff[]
  type: DiffType
}

export interface Comment {
  id: string
  file: string
  line: number
  lineEnd: number
  content: string
  createdAt: string
}
