interface Copy {
  keep?: boolean
  sizeBytes?: number
  /** What deleting this copy can give back. Smaller than the size for a sparse file. */
  freeableBytes?: number
}

/** What deleting every copy except the keeper gives back, at most. */
export function extraCopyBytes(files: Copy[], eachBytes = 0): number {
  return files.reduce((sum, file) => file.keep ? sum : sum + Number(file.freeableBytes ?? file.sizeBytes ?? eachBytes), 0)
}
