/** Wrap markdown tables in a scrollable, keyboard-reachable region. */
export default function rehypeTableWrapper() {
  return (tree) => {
    const wrap = (node) => {
      if (!node.children) return;
      node.children = node.children.map((child) => {
        if (child.type === 'element' && child.tagName === 'table') {
          return {
            type: 'element',
            tagName: 'div',
            properties: {
              className: ['table-wrapper'],
              role: 'region',
              tabIndex: '0',
              'aria-label': 'Table, scrollable horizontally',
            },
            children: [child],
          };
        }
        wrap(child);
        return child;
      });
    };
    wrap(tree);
  };
}
