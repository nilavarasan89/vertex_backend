import { env } from "../config/environment";
import { AppError } from "../errors/app-error";

export interface ChunkItem {
  chunk_index: number;
  page_number: number;
  heading: string | null;
  content: string;
  token_count: number;
  is_ocr: boolean;
  embedding: number[] | null;
}

export interface IngestionResponse {
  document_id: string;
  user_id: string;
  page_count: number;
  total_chunks: number;
  ocr_required: boolean;
  chunks: ChunkItem[];
}

export interface ChunkCandidate {
  id: string;
  chunk_index: number;
  page_number: number;
  heading: string | null;
  content: string;
  embedding_json: string | null;
}

export interface Citation {
  page: number;
  snippet: string;
  confidence: number;
}

export interface RagQueryRequest {
  conversation_id: string;
  document_id: string;
  question: string;
  chunks: ChunkCandidate[];
}

export interface RagQueryResponse {
  answer: string;
  citations: Citation[];
  model_name: string;
  tokens_used: number;
  grounded: boolean;
  retrieved_chunk_count: number;
}

export class AiClient {
  private static get baseUrl(): string {
    return env.AI_SERVICE_URL.replace(/\/+$/, "");
  }

  private static get internalSecret(): string {
    return env.INTERNAL_SERVICE_SECRET;
  }

  /**
   * Health and connectivity check to the AI microservice.
   */
  public static async checkHealth(): Promise<{ status: string; service: string; has_openai: boolean }> {
    try {
      const response = await fetch(`${this.baseUrl}/health`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new Error(`AI service health returned status ${response.status}`);
      }
      return (await response.json()) as { status: string; service: string; has_openai: boolean };
    } catch (err: any) {
      throw new AppError(
        503,
        "AiServiceUnavailable",
        `Vertex AI microservice is currently unreachable: ${err.message}`
      );
    }
  }

  /**
   * Ingests a PDF document via the AI microservice.
   */
  public static async ingestDocument(
    userId: string,
    documentId: string,
    fileBuffer: Buffer,
    fileName: string
  ): Promise<IngestionResponse> {
    try {
      const formData = new FormData();
      formData.append("document_id", documentId);
      const blob = new Blob([new Uint8Array(fileBuffer)], { type: "application/pdf" });
      formData.append("file", blob, fileName);

      const response = await fetch(`${this.baseUrl}/ingest`, {
        method: "POST",
        headers: {
          "X-Internal-Secret": this.internalSecret,
          "X-User-Id": userId,
        },
        body: formData,
      });

      if (!response.ok) {
        let errorDetail = `AI ingestion failed with HTTP ${response.status}`;
        try {
          const errJson: any = await response.json();
          if (errJson?.detail) {
            errorDetail = typeof errJson.detail === "string" ? errJson.detail : JSON.stringify(errJson.detail);
          }
        } catch {
          // Keep generic detail
        }
        throw new AppError(
          response.status === 413 ? 413 : 422,
          "AiIngestionError",
          errorDetail
        );
      }

      return (await response.json()) as IngestionResponse;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        503,
        "AiServiceUnavailable",
        `Vertex AI microservice is currently unreachable: ${err.message}`
      );
    }
  }

  /**
   * Executes a grounded RAG query against candidates.
   */
  public static async queryRag(
    userId: string,
    request: RagQueryRequest
  ): Promise<RagQueryResponse> {
    try {
      const response = await fetch(`${this.baseUrl}/rag/query`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Internal-Secret": this.internalSecret,
          "X-User-Id": userId,
        },
        body: JSON.stringify(request),
      });

      if (!response.ok) {
        let errorDetail = `AI RAG query failed with HTTP ${response.status}`;
        try {
          const errJson: any = await response.json();
          if (errJson?.detail) {
            errorDetail = typeof errJson.detail === "string" ? errJson.detail : JSON.stringify(errJson.detail);
          }
        } catch {
          // Keep generic detail
        }
        throw new AppError(
          response.status >= 500 ? 502 : 400,
          "AiQueryError",
          errorDetail
        );
      }

      return (await response.json()) as RagQueryResponse;
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        503,
        "AiServiceUnavailable",
        `Vertex AI microservice is currently unreachable: ${err.message}`
      );
    }
  }
}
