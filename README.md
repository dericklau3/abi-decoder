This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, install dependencies with Bun:

```bash
bun install
```

Then run the development server:

```bash
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Google Analytics 4 流量统计（可选）

GitHub Pages 部署默认使用 `G-BS168YCCD7`，直接加载 GA4。请勿再通过 GTM 重复安装同一统计代码。建议在网站数据流关闭增强型衡量，避免额外的自动事件。

如需更换 ID，可在 [GitHub Actions 变量](https://github.com/dericklau3/abi-decoder/settings/variables/actions) 设置 `NEXT_PUBLIC_GA_MEASUREMENT_ID`，设为 `off` 可禁用。修改后重新运行 [Deploy to GitHub Pages](https://github.com/dericklau3/abi-decoder/actions/workflows/deploy.yml)。其他平台和本地生产构建使用同名环境变量，未设置时不加载脚本。

开发模式不统计。以带有 `receivers` 参数的链接打开网站时，当前文档不加载统计脚本，直到重新加载不含该参数的页面。首次打开和页面路径变化各计一次，应用不为同页标签切换发送浏览事件，GA4 增强型衡量开启时仍可能自动记录。手动上报的页面地址不带查询参数和片段。发布后可在 [Google Analytics](https://analytics.google.com/) 的「报告 → 实时」确认访问。

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
