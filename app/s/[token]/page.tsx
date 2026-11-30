import { notFound } from "next/navigation";
import { getSurvey } from "@/lib/research";
import SurveyForm from "./survey-form";
export const dynamic="force-dynamic";
export default async function Page({params}:{params:Promise<{token:string}>}){const{token}=await params;const survey=getSurvey(token);if(!survey||survey.status!=="published")notFound();return <main className="public-survey"><div className="public-survey-card"><header className="public-survey-head"><small>MARKET RESEARCH</small><h1>{survey.title}</h1><p>{survey.description||"Your response will inform the research plan and evidence priorities."}</p></header><SurveyForm survey={survey}/></div></main>}
