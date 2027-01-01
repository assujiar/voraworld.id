/** One line icon from the admin sprite (public/static/assets/admin-icons.svg). Decorative: the control it sits in carries the name. */
export const Icon = ({ name, size = 22 }: { name: string; size?: number }) => (
  <svg className="icon" width={size} height={size} aria-hidden="true" focusable="false"><use href={`/static/assets/admin-icons.svg?v=1#${name}`} /></svg>
)
