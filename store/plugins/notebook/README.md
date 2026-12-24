# Notebook

For working something out on your files a step at a time. Ctrl+Enter runs a cell.

In a cell:

- `print(…)` writes a line.
- The value of the last expression (or what the cell returns) is shown: a list of objects as a table, anything else as JSON.
- `scope` is shared between cells: `scope.rows = …` in one, `scope.rows.length` in the next.
- `files` reads and writes the storage, `folder` is the folder the file view shows, and `await` works.

```js
const text = new TextDecoder().decode(await files.read(folder.target, files.join(folder.path, 'sales.csv')));
scope.rows = text.trim().split('\n').map(line => line.split(','));
scope.rows.length
```

**Save** writes a `.jsnb` file, which opens in the Notebook again. A room shares the cells, and each person runs them for themselves.

A cell's code runs in the page with your rights, like a plugin's. Read a notebook someone gave you before running it.
