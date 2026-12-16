import { useEffect } from 'react';

/** The page's main heading. It also names the browser tab. */
export default function Heading({ children, ...props }) {
  const title = [children].flat().join('');
  useEffect(() => { document.title = `${title} | Tomato`; }, [title]);
  return <h1 {...props}>{children}</h1>;
}
