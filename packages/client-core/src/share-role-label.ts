import type { ShareRole } from '@solus/contracts/sharing'

export function shareRoleLabel(role: ShareRole): string {
  switch (role) {
    case 'viewer': return 'Can view'
    case 'commenter': return 'Can comment'
    case 'editor': return 'Can edit'
    case 'custom': return 'Custom access'
  }
}
