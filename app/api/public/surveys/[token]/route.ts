import { NextResponse } from "next/server";
import { getSurvey, submitSurvey } from "@/lib/research";
export async function GET(_:Request,context:{params:Promise<{token:string}>}){const{token}=await context.params;const survey=getSurvey(token);if(!survey||survey.status!=="published")return NextResponse.json({error:"Survey not found"},{status:404});return NextResponse.json({survey});}
export async function POST(request:Request,context:{params:Promise<{token:string}>}){const{token}=await context.params;try{return NextResponse.json({id:submitSurvey(token,await request.json())},{status:201});}catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Submission failed"},{status:400});}}
