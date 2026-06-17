# Rablid

A modern React application with Tailwind CSS styling.

## Features

- ⚡ **Vite** - Lightning fast build tool and dev server
- ⚛️ **React 18** - Latest React with hooks
- 🎨 **Tailwind CSS** - Utility-first CSS framework
- 🔧 **PostCSS** - Transform styles with plugins

## Quick Start

### Prerequisites

- Node.js 18+ 
- npm or yarn

### Installation

```bash
npm install
```

### Development

```bash
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) to see your app in development.

### Build

```bash
npm run build
```

Builds the app for production to the `dist` folder.

### Preview

```bash
npm run preview
```

Preview the production build locally.

## Configuration

### Tailwind CSS

Tailwind is configured in `tailwind.config.js` with content scanning for `.jsx` and `.js` files in the `src` directory.

### PostCSS

PostCSS configuration in `postcss.config.js` enables Tailwind and Autoprefixer.

## Project Structure

```
rablid/
├── src/
│   ├── assets/        # Static assets
│   ├── App.jsx        # Main App component
│   ├── App.css        # App styles
│   ├── index.css      # Global styles
│   └── main.jsx       # Entry point
├── public/            # Static public files
├── tailwind.config.js # Tailwind configuration
├── postcss.config.js  # PostCSS configuration
├── vite.config.js     # Vite configuration
├── package.json
└── index.html
```

## Learn More

- [Vite Documentation](https://vitejs.dev)
- [React Documentation](https://react.dev)
- [Tailwind CSS Documentation](https://tailwindcss.com)

## License

MIT
