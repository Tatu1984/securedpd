export class ValidationError extends Error {
  kind = 'validation' as const
}
export class PermissionError extends Error {
  kind = 'permission' as const
}
