#!/usr/bin/env node
import { z } from 'zod';
import {
  WordPressRestClient,
  logger,
  createMcpServer,
  startServer
} from '@akungapaul/wp-mcp-shared';

const restClient = new WordPressRestClient({
  url: process.env.WORDPRESS_URL,
  username: process.env.WORDPRESS_USERNAME,
  appPassword: process.env.WORDPRESS_APP_PASSWORD
});

const tools = [
  {
    name: 'list_block_patterns',
    description: 'List all available block patterns',
    inputSchema: z.object({}),
    handler: async () => {
      const patterns = await restClient.getBlockPatterns();
      return {
        content: [{ type: 'text', text: JSON.stringify({ count: patterns.length, patterns }, null, 2) }]
      };
    }
  },
  {
    name: 'get_reusable_blocks',
    description: 'List all reusable blocks (block templates)',
    inputSchema: z.object({}),
    handler: async () => {
      const blocks = await restClient.getReusableBlocks();
      return {
        content: [{ type: 'text', text: JSON.stringify({ count: blocks.length, blocks }, null, 2) }]
      };
    }
  },
  {
    name: 'create_reusable_block',
    description: 'Create a new reusable block',
    inputSchema: z.object({
      title: z.string().describe('Block title'),
      content: z.string().describe('Block content (HTML or block markup)')
    }),
    handler: async (args) => {
      const block = await restClient.createReusableBlock({
        title: args.title,
        content: args.content,
        status: 'publish'
      });
      return {
        content: [{ type: 'text', text: JSON.stringify({ success: true, block }, null, 2) }]
      };
    }
  },
  {
    name: 'parse_blocks',
    description: 'Parse block content from a post to extract block structure',
    inputSchema: z.object({
      post_id: z.number().describe('Post ID to parse blocks from')
    }),
    handler: async (args) => {
      const post = await restClient.getPost(args.post_id);
      const content = post.content?.raw || post.content?.rendered || '';
      // Simple block parsing - extract block comments
      const blockRegex = /<!-- wp:([^\s]+)(\s+({.*?}))?\s*(\/)?-->/g;
      const blocks = [];
      let match;
      while ((match = blockRegex.exec(content)) !== null) {
        blocks.push({
          name: match[1],
          attributes: match[3] ? JSON.parse(match[3]) : {},
          selfClosing: !!match[4]
        });
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ post_id: args.post_id, blocks }, null, 2) }]
      };
    }
  },
  {
    name: 'render_blocks',
    description: 'Render block content to HTML',
    inputSchema: z.object({
      blocks: z.string().describe('Block markup to render')
    }),
    handler: async (args) => {
      // Create a temporary post to render blocks
      const tempPost = await restClient.createPost({
        title: 'Temp Block Render',
        content: args.blocks,
        status: 'draft'
      });
      const rendered = tempPost.content?.rendered || '';
      // Clean up temp post
      await restClient.deletePost(tempPost.id, true);
      return {
        content: [{ type: 'text', text: JSON.stringify({ rendered }, null, 2) }]
      };
    }
  },
  {
    name: 'convert_classic_to_blocks',
    description: 'Convert classic editor content to block format',
    inputSchema: z.object({
      html: z.string().describe('Classic HTML content to convert')
    }),
    handler: async (args) => {
      // Wrap HTML in classic block or convert common elements
      let blockContent = '';

      // Simple conversion - wrap paragraphs
      const paragraphs = args.html.split(/\n\n+/);
      for (const p of paragraphs) {
        if (p.trim()) {
          if (p.startsWith('<h1')) {
            blockContent += `<!-- wp:heading {"level":1} -->\n${p}\n<!-- /wp:heading -->\n\n`;
          } else if (p.startsWith('<h2')) {
            blockContent += `<!-- wp:heading -->\n${p}\n<!-- /wp:heading -->\n\n`;
          } else if (p.startsWith('<ul') || p.startsWith('<ol')) {
            blockContent += `<!-- wp:list -->\n${p}\n<!-- /wp:list -->\n\n`;
          } else if (p.startsWith('<img')) {
            blockContent += `<!-- wp:image -->\n<figure class="wp-block-image">${p}</figure>\n<!-- /wp:image -->\n\n`;
          } else {
            blockContent += `<!-- wp:paragraph -->\n<p>${p}</p>\n<!-- /wp:paragraph -->\n\n`;
          }
        }
      }

      return {
        content: [{ type: 'text', text: JSON.stringify({ blocks: blockContent.trim() }, null, 2) }]
      };
    }
  },
  {
    name: 'analyze_block_usage',
    description: 'Analyze block usage across the site',
    inputSchema: z.object({
      post_type: z.enum(['post', 'page', 'any']).default('any').describe('Filter by post type')
    }),
    handler: async (args) => {
      const params = { per_page: 100 };
      let posts = [];

      if (args.post_type === 'any' || args.post_type === 'post') {
        const p = await restClient.getPosts(params);
        posts = posts.concat(p);
      }
      if (args.post_type === 'any' || args.post_type === 'page') {
        const pages = await restClient.getPages(params);
        posts = posts.concat(pages);
      }

      const blockUsage = {};
      const blockRegex = /<!-- wp:([^\s]+)/g;

      for (const post of posts) {
        const content = post.content?.raw || post.content?.rendered || '';
        let match;
        while ((match = blockRegex.exec(content)) !== null) {
          const blockName = match[1];
          blockUsage[blockName] = (blockUsage[blockName] || 0) + 1;
        }
      }

      const sorted = Object.entries(blockUsage)
        .sort((a, b) => b[1] - a[1])
        .reduce((acc, [k, v]) => ({ ...acc, [k]: v }), {});

      return {
        content: [{ type: 'text', text: JSON.stringify({ total_posts_analyzed: posts.length, block_usage: sorted }, null, 2) }]
      };
    }
  }
];

const server = createMcpServer('wp-blocks-mcp', '1.0.0', tools);
startServer(server);
logger.info('wp-blocks-mcp server started');
