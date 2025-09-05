#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class PDFReaderServer {
  constructor() {
    this.server = new Server(
      {
        name: "pdf-reader-server",
        version: "0.1.0",
      },
      {
        capabilities: {
          tools: {},
        },
      },
    );

    this.setupToolHandlers();

    // Error handling
    this.server.onerror = (error) => console.error("[MCP Error]", error);
    process.on("SIGINT", async () => {
      await this.server.close();
      process.exit(0);
    });
  }

  setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "read_pdf",
          description: "Extract text content from a PDF file",
          inputSchema: {
            type: "object",
            properties: {
              file_path: {
                type: "string",
                description: "Path to the PDF file to read",
              },
              page_range: {
                type: "string",
                description:
                  "Optional page range (e.g., '1-5', '3', 'all'). Defaults to 'all'",
                default: "all",
              },
            },
            required: ["file_path"],
          },
        },
        {
          name: "get_pdf_info",
          description: "Get metadata and information about a PDF file",
          inputSchema: {
            type: "object",
            properties: {
              file_path: {
                type: "string",
                description: "Path to the PDF file",
              },
            },
            required: ["file_path"],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case "read_pdf":
            return await this.readPDF(args.file_path, args.page_range);

          case "get_pdf_info":
            return await this.getPDFInfo(args.file_path);

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `Error: ${error.message}`,
            },
          ],
        };
      }
    });
  }

  async readPDF(filePath, pageRange = "all") {
    try {
      // Resolve absolute path
      const absolutePath = path.resolve(filePath);

      // Check if file exists
      await fs.access(absolutePath);

      // Read the PDF file using pdf.js
      const dataBuffer = await fs.readFile(absolutePath);
      const data = await this.parsePDFWithPdfjs(dataBuffer);

      let text = data.text;
      let pageInfo = `Total pages: ${data.numPages}`;

      // Handle page range if specified
      if (pageRange !== "all") {
        const pages = await this.extractPageRange(data, pageRange);
        text = pages.text;
        pageInfo = `Pages ${pageRange} of ${data.numPages}`;
      }

      return {
        content: [
          {
            type: "text",
            text: `PDF Content from: ${filePath}\n${pageInfo}\n\n${text}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to read PDF: ${error.message}`);
    }
  }

  async getPDFInfo(filePath) {
    try {
      const absolutePath = path.resolve(filePath);
      await fs.access(absolutePath);

      const dataBuffer = await fs.readFile(absolutePath);
      const data = await this.parsePDFWithPdfjs(dataBuffer);

      const fileStats = await fs.stat(absolutePath);

      const info = {
        file_path: absolutePath,
        file_size: `${(fileStats.size / 1024 / 1024).toFixed(2)} MB`,
        number_of_pages: data.numPages,
        text_length: data.text.length,
        title: data.metadata?.Title || "Not specified",
        author: data.metadata?.Author || "Not specified",
        subject: data.metadata?.Subject || "Not specified",
        creator: data.metadata?.Creator || "Not specified",
        creation_date: data.metadata?.CreationDate || "Not specified",
        modification_date: data.metadata?.ModDate || "Not specified",
      };

      return {
        content: [
          {
            type: "text",
            text: `PDF Information:\n${JSON.stringify(info, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get PDF info: ${error.message}`);
    }
  }

  async extractPageRange(pdfData, pageRange) {
    if (pageRange === "all") {
      return pdfData;
    }

    // Parse page range
    let startPage = 1,
      endPage = pdfData.numPages;

    const match = pageRange.match(/^(\d+)(?:-(\d+))?$/);
    if (match) {
      startPage = parseInt(match[1]);
      endPage = match[2] ? parseInt(match[2]) : startPage;
    }

    // Extract text from specified pages only
    let pageText = "";
    for (
      let pageNum = startPage;
      pageNum <= Math.min(endPage, pdfData.numPages);
      pageNum++
    ) {
      if (pdfData.pages[pageNum - 1]) {
        pageText += `\n--- Page ${pageNum} ---\n`;
        pageText += pdfData.pages[pageNum - 1];
        pageText += "\n";
      }
    }

    return {
      text: pageText || pdfData.text,
      numPages: pdfData.numPages,
    };
  }

  async parsePDFWithPdfjs(buffer) {
    const doc = await pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    }).promise;

    const numPages = doc.numPages;
    const pages = [];
    let fullText = "";

    // Extract text from all pages
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => item.str).join(" ");
      pages.push(pageText);
      fullText += pageText + "\n";
    }

    // Try to get metadata
    let metadata = {};
    try {
      metadata = await doc.getMetadata();
      metadata = metadata.info || {};
    } catch (e) {
      // Metadata might not be available
    }

    return {
      text: fullText.trim(),
      numPages: numPages,
      pages: pages,
      metadata: metadata,
    };
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("PDF Reader MCP server running on stdio");
  }
}

const server = new PDFReaderServer();
server.run().catch(console.error);
